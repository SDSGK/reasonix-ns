package console

// This file owns the console job ledger (runtime/jobs.json) and smart launch helpers.
// Every private symbol carries the "jobs" prefix to avoid collisions with parallel files.
// See DESIGN-config.md for the persistence layout.

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"reasonix/internal/base/fileutil"
)

const (
	jobsFileName         = "jobs.json"
	jobsTTL              = 30 * time.Minute
	jobsMax              = 200
	jobsPortReleaseWait  = 5 * time.Second
	jobsDefaultListLimit = 20
)

// JobError is the typed failure surfaced by console jobs. Frontends switch on
// Code rather than parsing the human-readable Message.
type JobError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *JobError) Error() string {
	if e == nil {
		return ""
	}
	if e.Code == "" {
		return e.Message
	}
	return e.Code + ": " + e.Message
}

// Job error codes, kept in sync with project-console/lib/errors.js.
const (
	JobCodeValidationFailed    = "VALIDATION_FAILED"
	JobCodePortInUse           = "PORT_IN_USE"
	JobCodeAlreadyRunning      = "ALREADY_RUNNING"
	JobCodeBuildInProgress     = "BUILD_IN_PROGRESS"
	JobCodeOperationInProgress = "OPERATION_IN_PROGRESS"
	JobCodeNotCancellable      = "JOB_NOT_CANCELLABLE"
	JobCodeInternal            = "INTERNAL"
)

var (
	jobsMu sync.Mutex
	// jobsRecovered marks runtime dirs whose ledger has been repaired once in
	// this process, so a queued job is never mistaken for an orphan on the
	// next read (only a real restart should cancel it).
	jobsRecovered = map[string]bool{}

	// Seams for tests; production always uses the real process/build helpers.
	jobsBuildFn    = BuildProject
	jobsStartFn    = StartProject
	jobsStopFn     = StopProject
	jobsStaleFn    = SourcesStale
	jobsArtifactFn = jobsArtifactMissing
)

// jobsRecord is the persisted form of one job. Job's fields are promoted into
// the JSON object so the file matches project-console's flat job view.
type jobsRecord struct {
	Job
	Result *StartResult `json:"result,omitempty"`
	Error  *JobError    `json:"error,omitempty"`
}

type jobsLedger struct {
	Version int          `json:"version"`
	SavedAt string       `json:"savedAt,omitempty"`
	Jobs    []jobsRecord `json:"jobs"`
}

// jobsTerminal reports whether a status is final and therefore retained only
// for jobsTTL / while the ledger has fewer than jobsMax entries.
func jobsTerminal(status JobStatus) bool {
	switch status {
	case JobSucceeded, JobFailed, JobCancelled:
		return true
	default:
		return false
	}
}

func jobsCancelable(action JobAction) bool {
	return action == JobBuild || action == JobQuick
}

func jobsPath(runtimeDir string) string { return filepath.Join(runtimeDir, jobsFileName) }

func jobsNewID() string {
	var buf [8]byte
	if _, err := rand.Read(buf[:]); err == nil {
		return "job-" + hex.EncodeToString(buf[:])
	}
	return fmt.Sprintf("job-%016x", time.Now().UnixNano())
}

func jobsParseTime(stamp string) (time.Time, bool) {
	if strings.TrimSpace(stamp) == "" {
		return time.Time{}, false
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339} {
		if t, err := time.Parse(layout, stamp); err == nil {
			return t, true
		}
	}
	return time.Time{}, false
}

func jobsSortKey(rec jobsRecord) string {
	if jobsTerminal(rec.Status) {
		if stamp, ok := jobsParseTime(rec.FinishedAt); ok {
			return stamp.UTC().Format(time.RFC3339Nano) + "#" + rec.ID
		}
	}
	return rec.CreatedAt + "#" + rec.ID
}

func jobsNewer(a, b jobsRecord) bool {
	aTerminal, bTerminal := jobsTerminal(a.Status), jobsTerminal(b.Status)
	if aTerminal != bTerminal {
		return !aTerminal // unfinished jobs are always more important
	}
	return jobsSortKey(a) > jobsSortKey(b)
}

// jobsDecode accepts both {version,savedAt,jobs:[...]} and a bare array so a
// ledger copied from project-console can be read directly.
func jobsDecode(body []byte) (jobsLedger, error) {
	var ledger jobsLedger
	if err := json.Unmarshal(body, &ledger); err == nil {
		return ledger, nil
	}
	var list []jobsRecord
	if err := json.Unmarshal(body, &list); err != nil {
		return jobsLedger{}, fmt.Errorf("console jobs: decode ledger: %w", err)
	}
	return jobsLedger{Version: 1, Jobs: list}, nil
}

// jobsPrune drops terminal jobs older than 30 minutes, then caps the ledger at
// 200 entries (unfinished jobs first, newest first).
func jobsPrune(ledger jobsLedger) (jobsLedger, bool) {
	cutoff := time.Now().Add(-jobsTTL)
	kept := make([]jobsRecord, 0, len(ledger.Jobs))
	changed := false
	for _, rec := range ledger.Jobs {
		if jobsTerminal(rec.Status) {
			when, ok := jobsParseTime(rec.FinishedAt)
			if !ok {
				when, ok = jobsParseTime(rec.CreatedAt)
			}
			if ok && when.Before(cutoff) {
				changed = true
				continue
			}
		}
		kept = append(kept, rec)
	}
	if len(kept) > jobsMax {
		sort.SliceStable(kept, func(i, j int) bool { return jobsNewer(kept[i], kept[j]) })
		kept = kept[:jobsMax]
		changed = true
	}
	ledger.Jobs = kept
	return ledger, changed
}

func jobsWriteLocked(runtimeDir string, ledger jobsLedger) error {
	if err := os.MkdirAll(runtimeDir, configDirPerm); err != nil {
		return fmt.Errorf("console jobs: create runtime dir: %w", err)
	}
	ledger, _ = jobsPrune(ledger)
	if ledger.Jobs == nil {
		ledger.Jobs = []jobsRecord{}
	}
	ledger.Version = 1
	ledger.SavedAt = nowRFC3339()
	body, err := marshalIndent(ledger)
	if err != nil {
		return fmt.Errorf("console jobs: encode ledger: %w", err)
	}
	jobsRecovered[filepath.Clean(runtimeDir)] = true
	return fileutil.AtomicWriteFile(jobsPath(runtimeDir), body, configFilePerm)
}

// jobsReadLocked loads and prunes the ledger. On the first read of a runtime
// dir in this process, jobs left unfinished by a previous console run are
// marked cancelled (they cannot be resumed) and the repair is persisted.
func jobsReadLocked(runtimeDir string) (jobsLedger, error) {
	body, err := os.ReadFile(jobsPath(runtimeDir))
	if errors.Is(err, os.ErrNotExist) {
		jobsRecovered[filepath.Clean(runtimeDir)] = true
		return jobsLedger{Version: 1, Jobs: []jobsRecord{}}, nil
	}
	if err != nil {
		return jobsLedger{}, fmt.Errorf("console jobs: read ledger: %w", err)
	}
	ledger, err := jobsDecode(body)
	if err != nil {
		return jobsLedger{}, err
	}
	changed := false
	key := filepath.Clean(runtimeDir)
	if !jobsRecovered[key] {
		stamp := nowRFC3339()
		for i := range ledger.Jobs {
			if jobsTerminal(ledger.Jobs[i].Status) {
				continue
			}
			ledger.Jobs[i].Status = JobCancelled
			ledger.Jobs[i].FinishedAt = stamp
			ledger.Jobs[i].Cancelable = false
			changed = true
		}
		jobsRecovered[key] = true
	}
	pruned, prunedChanged := jobsPrune(ledger)
	ledger = pruned
	changed = changed || prunedChanged
	if changed {
		if err := jobsWriteLocked(runtimeDir, ledger); err != nil {
			return ledger, err
		}
	}
	return ledger, nil
}

// jobsRecover restores an externally written ledger (e.g. a test that
// simulates a console restart) by forgetting this process's recovery flag.
func jobsRecover() { jobsRecovered = map[string]bool{} }

// jobsMutateLocked applies fn to one record, inserting a queued record when
// the id is unknown (RunJob may be called without a prior NewJob).
func jobsMutateLocked(runtimeDir, jobID string, fn func(*jobsRecord)) error {
	ledger, err := jobsReadLocked(runtimeDir)
	if err != nil {
		return err
	}
	idx := -1
	for i := range ledger.Jobs {
		if ledger.Jobs[i].ID == jobID {
			idx = i
			break
		}
	}
	if idx < 0 {
		ledger.Jobs = append(ledger.Jobs, jobsRecord{Job: Job{
			ID:        jobID,
			Status:    JobQueued,
			CreatedAt: nowRFC3339(),
		}})
		idx = len(ledger.Jobs) - 1
	}
	fn(&ledger.Jobs[idx])
	return jobsWriteLocked(runtimeDir, ledger)
}

func jobsMutate(runtimeDir, jobID string, fn func(*jobsRecord)) error {
	jobsMu.Lock()
	defer jobsMu.Unlock()
	return jobsMutateLocked(runtimeDir, jobID, fn)
}

// jobsClassify maps low-level process/build errors onto the typed codes the
// frontend switches on. A JobError passes through unchanged.
func jobsClassify(err error) *JobError {
	if err == nil {
		return nil
	}
	var typed *JobError
	if errors.As(err, &typed) {
		return typed
	}
	msg := err.Error()
	low := strings.ToLower(msg)
	code := JobCodeInternal
	switch {
	case strings.Contains(low, "port ") && strings.Contains(low, "in use"),
		strings.Contains(low, "port_in_use"), strings.Contains(low, "端口"):
		code = JobCodePortInUse
	case strings.Contains(low, "already running"), strings.Contains(low, "已在运行"):
		code = JobCodeAlreadyRunning
	case strings.Contains(low, "build in progress"), strings.Contains(low, "编译正在进行"):
		code = JobCodeBuildInProgress
	case strings.Contains(low, "not cancellable"), strings.Contains(low, "不可取消"):
		code = JobCodeNotCancellable
	case strings.Contains(low, "in progress"), strings.Contains(low, "进行中"):
		code = JobCodeOperationInProgress
	case strings.Contains(low, "validation"), strings.Contains(low, "invalid "),
		strings.Contains(low, "missing"), strings.Contains(low, "empty runtime dir"),
		strings.Contains(low, "unknown task type"):
		code = JobCodeValidationFailed
	}
	return &JobError{Code: code, Message: msg}
}

func jobsWrap(err error) error {
	if err == nil {
		return nil
	}
	return jobsClassify(err)
}

// jobsProjectDir is the per-project runtime directory holding process.json,
// build-status.json and build logs; runtimeDir is the root runtime directory
// holding jobs.json.
func jobsProjectDir(runtimeDir, projectID string) (string, error) {
	if strings.TrimSpace(runtimeDir) == "" {
		return "", &JobError{Code: JobCodeValidationFailed, Message: "console jobs: empty runtime dir"}
	}
	if err := ValidateProjectID(projectID); err != nil {
		return "", &JobError{Code: JobCodeValidationFailed, Message: err.Error()}
	}
	return filepath.Join(runtimeDir, filepath.FromSlash(projectID)), nil
}

// jobsRemember lets StopProject and BuildProject locate the same per-project
// runtime directory without requiring a separate SetProcessRuntimeRoot call.
func jobsRemember(p Project, runtimeDir string) {
	dir, err := jobsProjectDir(runtimeDir, p.ID)
	if err != nil {
		return
	}
	procRememberRuntime(p.ID, dir)
}

// jobsArtifactMissing reports whether a compiled artifact is absent. Web dev
// servers need none; Boot projects need a jar/war under target/.
func jobsArtifactMissing(p Project) bool {
	switch p.Mode {
	case ModeWeb:
		return false
	case ModeBoot:
		return procBootArtifact(p) == ""
	case ModeWebRoot:
		if p.Legacy == nil || p.Legacy.WebRoot == "" {
			return true
		}
		classes := filepath.Join(p.Legacy.WebRoot, "WEB-INF", "classes")
		matches, _ := filepath.Glob(filepath.Join(classes, "**", "*.class"))
		return len(matches) == 0
	default:
		return false
	}
}

// jobsStartSmart performs the "smart" launch: compile first (quick, no clean)
// when sources moved since the last successful build or an artifact is
// missing, then start on the project's configured port.
func jobsStartSmart(p Project, settings Settings, runtimeDir string) (StartResult, error) {
	dir, err := jobsProjectDir(runtimeDir, p.ID)
	if err != nil {
		return StartResult{}, err
	}
	jobsRemember(p, runtimeDir)
	steps := []string{}
	if jobsStaleFn(p, dir) || jobsArtifactFn(p) {
		if _, err := jobsBuildFn(p, settings, BuildOptions{Quick: true}); err != nil {
			return StartResult{}, jobsWrap(fmt.Errorf("console jobs: quick build: %w", err))
		}
		steps = append(steps, "quick build")
	}
	res, err := jobsStartFn(p, settings, dir)
	if err != nil {
		return StartResult{}, jobsWrap(fmt.Errorf("console jobs: start: %w", err))
	}
	res.Steps = append(steps, res.Steps...)
	return res, nil
}

func jobsExecute(runtimeDir string, job *jobsRecord, p Project, settings Settings) (*StartResult, error) {
	switch job.Action {
	case JobStart:
		dir, err := jobsProjectDir(runtimeDir, p.ID)
		if err != nil {
			return nil, err
		}
		jobsRemember(p, runtimeDir)
		res, err := jobsStartFn(p, settings, dir)
		if err != nil {
			return nil, jobsWrap(fmt.Errorf("console jobs: start: %w", err))
		}
		return &res, nil
	case JobStop:
		jobsRemember(p, runtimeDir)
		if err := jobsStopFn(p, settings); err != nil {
			return nil, jobsWrap(fmt.Errorf("console jobs: stop: %w", err))
		}
		return nil, nil
	case JobRestart:
		res, err := SmartRestart(p, settings, runtimeDir)
		if err != nil {
			return nil, err
		}
		return &res, nil
	case JobBuild:
		jobsRemember(p, runtimeDir)
		if _, err := jobsBuildFn(p, settings, BuildOptions{Quick: true}); err != nil {
			return nil, jobsWrap(fmt.Errorf("console jobs: build: %w", err))
		}
		return nil, nil
	case JobQuick:
		res, err := jobsStartSmart(p, settings, runtimeDir)
		if err != nil {
			return nil, err
		}
		return &res, nil
	default:
		return nil, &JobError{Code: JobCodeValidationFailed, Message: fmt.Sprintf("console jobs: unknown action %q", job.Action)}
	}
}

// NewJob builds a queued job snapshot. Persistence happens on the first
// RunJob update so callers need only hand the id to their async runner.
func NewJob(action JobAction, projectID string) Job {
	return Job{
		ID:         jobsNewID(),
		ProjectID:  projectID,
		Action:     action,
		Status:     JobQueued,
		CreatedAt:  nowRFC3339(),
		Cancelable: jobsCancelable(action),
	}
}

// RunJob executes one job synchronously; callers that need a non-blocking API
// should start it with `go RunJob(...)`. Every status transition is persisted.
func RunJob(jobID string, action JobAction, p Project, settings Settings, runtimeDir string) {
	if strings.TrimSpace(jobID) == "" {
		return
	}
	// Ensure the record exists before the first transition.
	_ = jobsMutate(runtimeDir, jobID, func(rec *jobsRecord) {
		if rec.ProjectID == "" {
			rec.ProjectID = p.ID
		}
		if rec.Action == "" {
			rec.Action = action
			rec.Cancelable = jobsCancelable(action)
		}
	})
	_ = jobsMutate(runtimeDir, jobID, func(rec *jobsRecord) {
		if jobsTerminal(rec.Status) {
			return
		}
		rec.Status = JobRunning
		if rec.StartedAt == "" {
			rec.StartedAt = nowRFC3339()
		}
	})

	var (
		res    *StartResult
		err    error
		jobErr *JobError
	)
	func() {
		defer func() {
			if panicValue := recover(); panicValue != nil {
				jobErr = &JobError{Code: JobCodeInternal, Message: fmt.Sprintf("console jobs: panic: %v", panicValue)}
			}
		}()
		snapshot := Job{ID: jobID, ProjectID: p.ID, Action: action}
		jrec := jobsRecord{Job: snapshot}
		res, err = jobsExecute(runtimeDir, &jrec, p, settings)
	}()
	if err != nil {
		jobErr = jobsClassify(err)
	}
	final := JobSucceeded
	if jobErr != nil {
		final = JobFailed
	}
	_ = jobsMutate(runtimeDir, jobID, func(rec *jobsRecord) {
		if jobsTerminal(rec.Status) && rec.Status != JobRunning {
			return
		}
		rec.Status = final
		rec.FinishedAt = nowRFC3339()
		rec.Cancelable = false
		rec.Result = res
		rec.Error = jobErr
	})
}

// ListJobs returns jobs newest-first, optionally filtered by project id.
func ListJobs(runtimeDir string, projectID string) []Job {
	jobsMu.Lock()
	defer jobsMu.Unlock()
	ledger, err := jobsReadLocked(runtimeDir)
	if err != nil {
		return []Job{}
	}
	out := make([]Job, 0, len(ledger.Jobs))
	for _, rec := range ledger.Jobs {
		if projectID != "" && rec.ProjectID != projectID {
			continue
		}
		out = append(out, rec.Job)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].CreatedAt > out[j].CreatedAt })
	if len(out) > jobsDefaultListLimit {
		out = out[:jobsDefaultListLimit]
	}
	return out
}

// GetJob looks up one job by id, including jobs restored from a previous run.
func GetJob(runtimeDir string, jobID string) (*Job, error) {
	jobsMu.Lock()
	defer jobsMu.Unlock()
	ledger, err := jobsReadLocked(runtimeDir)
	if err != nil {
		return nil, err
	}
	for i := range ledger.Jobs {
		if ledger.Jobs[i].ID == jobID {
			job := ledger.Jobs[i].Job
			return &job, nil
		}
	}
	return nil, fmt.Errorf("console jobs: task %q not found", jobID)
}

// SmartStart compiles first when sources are stale or artifacts are missing,
// then launches p without changing its configured port.
func SmartStart(p Project, settings Settings, runtimeDir string) (StartResult, error) {
	return jobsStartSmart(p, settings, runtimeDir)
}

// SmartRestart stops p, waits for its port to be released, optionally does a
// quick build, then starts it again on the same port.
func SmartRestart(p Project, settings Settings, runtimeDir string) (StartResult, error) {
	dir, err := jobsProjectDir(runtimeDir, p.ID)
	if err != nil {
		return StartResult{}, err
	}
	jobsRemember(p, runtimeDir)
	if err := jobsStopFn(p, settings); err != nil {
		return StartResult{}, jobsWrap(fmt.Errorf("console jobs: stop: %w", err))
	}
	if p.Port != nil && *p.Port > 0 {
		procWaitPortFree(*p.Port, jobsPortReleaseWait)
	}
	res, err := jobsStartSmart(p, settings, dir)
	if err != nil {
		return StartResult{}, err
	}
	if p.Port != nil && res.Port == 0 {
		res.Port = *p.Port // the configured port never changes across a restart
	}
	return res, nil
}

// StartAll launches every project and returns one error entry per project
// (nil means success). Callers that want to skip disabled/running projects
// should filter the slice before calling.
func StartAll(projects []Project, settings Settings, runtimeDir string) map[string]error {
	errs := make(map[string]error, len(projects))
	for _, p := range projects {
		_, err := SmartStart(p, settings, runtimeDir)
		errs[p.ID] = err
	}
	return errs
}

// StopAll stops every project and returns one error entry per project.
func StopAll(projects []Project, settings Settings, runtimeDir string) map[string]error {
	errs := make(map[string]error, len(projects))
	for _, p := range projects {
		jobsRemember(p, runtimeDir)
		errs[p.ID] = jobsWrap(jobsStopFn(p, settings))
	}
	return errs
}

// jobsCancel marks a build job cancelled and kills its compile tree. Start,
// stop and restart jobs are deliberately not cancellable (see README).
func jobsCancel(runtimeDir, jobID string, p Project) error {
	jobsMu.Lock()
	defer jobsMu.Unlock()
	ledger, err := jobsReadLocked(runtimeDir)
	if err != nil {
		return err
	}
	idx := -1
	for i := range ledger.Jobs {
		if ledger.Jobs[i].ID == jobID {
			idx = i
			break
		}
	}
	if idx < 0 {
		return &JobError{Code: JobCodeValidationFailed, Message: fmt.Sprintf("console jobs: task %q not found", jobID)}
	}
	rec := ledger.Jobs[idx]
	if jobsTerminal(rec.Status) || !jobsCancelable(rec.Action) || !rec.Cancelable {
		return &JobError{Code: JobCodeNotCancellable, Message: "console jobs: only running build jobs can be cancelled"}
	}
	if err := CancelBuild(p, runtimeDir); err != nil {
		return jobsWrap(err)
	}
	ledger.Jobs[idx].Status = JobCancelled
	ledger.Jobs[idx].FinishedAt = nowRFC3339()
	ledger.Jobs[idx].Cancelable = false
	return jobsWriteLocked(runtimeDir, ledger)
}
