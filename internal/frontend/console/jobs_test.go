package console

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"reasonix/internal/base/fileutil"
	"reasonix/internal/base/testenv"
)

// jobsWithSeams swaps the process/build seams and restores them after the test.
func jobsWithSeams(t *testing.T, start func(Project, Settings, string) (StartResult, error), stop func(Project, Settings) error, build func(Project, Settings, BuildOptions) (BuildResult, error), stale func(Project, string) bool, artifact func(Project) bool) {
	t.Helper()
	oldStart, oldStop, oldBuild := jobsStartFn, jobsStopFn, jobsBuildFn
	oldStale, oldArtifact := jobsStaleFn, jobsArtifactFn
	jobsStartFn, jobsStopFn, jobsBuildFn = start, stop, build
	jobsStaleFn, jobsArtifactFn = stale, artifact
	t.Cleanup(func() {
		jobsStartFn, jobsStopFn, jobsBuildFn = oldStart, oldStop, oldBuild
		jobsStaleFn, jobsArtifactFn = oldStale, oldArtifact
	})
}

func jobsNoopSeams(t *testing.T) *[]string {
	t.Helper()
	calls := &[]string{}
	jobsWithSeams(t,
		func(p Project, _ Settings, _ string) (StartResult, error) {
			*calls = append(*calls, "start")
			return StartResult{OK: true, PID: 1234, Port: 8080}, nil
		},
		func(Project, Settings) error { *calls = append(*calls, "stop"); return nil },
		func(Project, Settings, BuildOptions) (BuildResult, error) {
			*calls = append(*calls, "build")
			return BuildResult{OK: true}, nil
		},
		func(Project, string) bool { return false },
		func(Project) bool { return false },
	)
	return calls
}

func jobsFixtureProject() Project {
	port := 8080
	return Project{ID: "demo/app", Name: "demo", Mode: ModeBoot, Port: &port}
}

func jobsWriteLedger(t *testing.T, dir string, entries ...jobsRecord) {
	t.Helper()
	if err := os.MkdirAll(dir, configDirPerm); err != nil {
		t.Fatal(err)
	}
	ledger := jobsLedger{Version: 1, SavedAt: nowRFC3339(), Jobs: entries}
	body, err := marshalIndent(ledger)
	if err != nil {
		t.Fatal(err)
	}
	if err := fileutil.AtomicWriteFile(jobsPath(dir), body, configFilePerm); err != nil {
		t.Fatal(err)
	}
}

func TestJobsLedgerPersistence(t *testing.T) {
	dir := testenv.TempDir(t)
	job := NewJob(JobQuick, "demo/app")
	job.Status = JobSucceeded
	job.StartedAt = nowRFC3339()
	job.FinishedAt = nowRFC3339()
	jobsWriteLedger(t, dir, jobsRecord{Job: job})

	got, err := GetJob(dir, job.ID)
	if err != nil {
		t.Fatalf("GetJob: %v", err)
	}
	if got.Status != JobSucceeded || got.Action != JobQuick || got.ProjectID != "demo/app" {
		t.Fatalf("unexpected job: %+v", got)
	}
	list := ListJobs(dir, "demo/app")
	if len(list) != 1 || list[0].ID != job.ID {
		t.Fatalf("ListJobs: %+v", list)
	}
	if len(ListJobs(dir, "other")) != 0 {
		t.Fatal("unexpected cross-project job")
	}
	// No .tmp file may survive a successful atomic write.
	matches, _ := filepath.Glob(filepath.Join(dir, jobsFileName+".*"))
	if len(matches) != 0 {
		t.Fatalf("temp file left behind: %v", matches)
	}
}

func TestJobsRestoreCancelsUnfinished(t *testing.T) {
	dir := testenv.TempDir(t)
	stamp := nowRFC3339()
	queued := NewJob(JobBuild, "demo/app")
	queued.Status, queued.CreatedAt = JobQueued, stamp
	queued.Cancelable = true
	running := NewJob(JobStart, "demo/app")
	running.Status, running.CreatedAt, running.StartedAt = JobRunning, stamp, stamp
	done := NewJob(JobStop, "demo/app")
	done.Status, done.CreatedAt, done.FinishedAt = JobSucceeded, stamp, stamp

	jobsWriteLedger(t, dir,
		jobsRecord{Job: queued},
		jobsRecord{Job: running},
		jobsRecord{Job: done},
	)
	// Simulate a console restart: the in-memory recovery marker is gone.
	jobsRecover()
	t.Cleanup(jobsRecover)

	for _, id := range []string{queued.ID, running.ID} {
		got, err := GetJob(dir, id)
		if err != nil {
			t.Fatalf("GetJob(%s): %v", id, err)
		}
		if got.Status != JobCancelled || got.FinishedAt == "" || got.Cancelable {
			t.Fatalf("not cancelled on restore: %+v", got)
		}
	}
	gotDone, err := GetJob(dir, done.ID)
	if err != nil || gotDone.Status != JobSucceeded {
		t.Fatalf("terminal job changed: %+v %v", gotDone, err)
	}
	// A second load does not re-cancel a job created after recovery.
	fresh := NewJob(JobStart, "demo/app")
	_ = jobsMutate(dir, fresh.ID, func(rec *jobsRecord) { rec.Status = JobRunning })
	gotFresh, err := GetJob(dir, fresh.ID)
	if err != nil || gotFresh.Status != JobRunning {
		t.Fatalf("in-flight job cancelled spuriously: %+v %v", gotFresh, err)
	}
	body, err := os.ReadFile(jobsPath(dir))
	if err != nil || !strings.Contains(string(body), string(JobCancelled)) {
		t.Fatalf("restored ledger not persisted: %v", err)
	}
}

func TestJobsPruneTTL(t *testing.T) {
	old := time.Now().Add(-31 * time.Minute).UTC().Format(time.RFC3339)
	fresh := nowRFC3339()
	entries := []jobsRecord{
		{Job: Job{ID: "expired", Status: JobSucceeded, CreatedAt: old, FinishedAt: old, ProjectID: "p"}},
		{Job: Job{ID: "fresh", Status: JobFailed, CreatedAt: fresh, FinishedAt: fresh, ProjectID: "p"}},
		{Job: Job{ID: "active", Status: JobRunning, CreatedAt: old, ProjectID: "p"}},
	}
	ledger, changed := jobsPrune(jobsLedger{Jobs: entries})
	if !changed || len(ledger.Jobs) != 2 {
		t.Fatalf("TTL pruning wrong: %+v %v", ledger.Jobs, changed)
	}
	ids := map[string]bool{}
	for _, rec := range ledger.Jobs {
		ids[rec.ID] = true
	}
	if ids["expired"] || !ids["fresh"] || !ids["active"] {
		t.Fatalf("TTL pruning wrong: %v", ids)
	}
	// The pruned ledger must be what is persisted by jobsWriteLocked.
	dir := testenv.TempDir(t)
	if err := jobsWriteLocked(dir, jobsLedger{Jobs: entries}); err != nil {
		t.Fatal(err)
	}
	body, err := os.ReadFile(jobsPath(dir))
	if err != nil || strings.Contains(string(body), `"expired"`) {
		t.Fatalf("expired job still on disk: %v", err)
	}
}

func TestJobsPruneCap200(t *testing.T) {
	stamp := nowRFC3339()
	entries := make([]jobsRecord, 0, jobsMax+5)
	for i := range jobsMax + 5 {
		entries = append(entries, jobsRecord{Job: Job{
			ID:         jobsTestID(i),
			Status:     JobSucceeded,
			CreatedAt:  stamp,
			FinishedAt: stamp,
			ProjectID:  "p",
		}})
	}
	ledger, changed := jobsPrune(jobsLedger{Jobs: entries})
	if !changed || len(ledger.Jobs) != jobsMax {
		t.Fatalf("cap failed: %d %v", len(ledger.Jobs), changed)
	}
}

func jobsTestID(i int) string {
	const digits = "0123456789abcdef"
	if i == 0 {
		return "job-0"
	}
	var out strings.Builder
	out.WriteString("job-")
	for i > 0 {
		out.WriteString(string(digits[i%16]))
		i /= 16
	}
	return out.String()
}

func TestJobErrorCodes(t *testing.T) {
	cases := []struct {
		err  error
		code string
	}{
		{&JobError{Code: JobCodeValidationFailed, Message: "bad"}, JobCodeValidationFailed},
		{&JobError{Code: JobCodePortInUse, Message: "port"}, JobCodePortInUse},
		{&JobError{Code: JobCodeAlreadyRunning, Message: "running"}, JobCodeAlreadyRunning},
		{&JobError{Code: JobCodeBuildInProgress, Message: "building"}, JobCodeBuildInProgress},
		{&JobError{Code: JobCodeOperationInProgress, Message: "busy"}, JobCodeOperationInProgress},
		{&JobError{Code: JobCodeNotCancellable, Message: "terminal"}, JobCodeNotCancellable},
		{errors.New("console: port 8080 already in use by pid(s) [9]"), JobCodePortInUse},
		{errors.New("console: project already running (pid 9)"), JobCodeAlreadyRunning},
		{errors.New("console: build in progress"), JobCodeBuildInProgress},
		{errors.New("console: operation in progress"), JobCodeOperationInProgress},
		{errors.New("console: invalid project id"), JobCodeValidationFailed},
		{errors.New("mystery"), JobCodeInternal},
	}
	for _, tc := range cases {
		got := jobsClassify(tc.err)
		if got == nil || got.Code != tc.code {
			t.Errorf("jobsClassify(%v) = %+v, want %s", tc.err, got, tc.code)
		}
		if !strings.Contains(got.Error(), got.Message) {
			t.Errorf("Error() lost message: %q", got.Error())
		}
	}
}

func TestSmartStartDecidesQuickBuild(t *testing.T) {
	p := jobsFixtureProject()
	settings := DefaultSettings()

	t.Run("fresh sources skip build", func(t *testing.T) {
		calls := jobsNoopSeams(t)
		if _, err := SmartStart(p, settings, testenv.TempDir(t)); err != nil {
			t.Fatal(err)
		}
		if strings.Join(*calls, ",") != "start" {
			t.Fatalf("calls = %v", *calls)
		}
	})

	t.Run("stale sources trigger quick build then start", func(t *testing.T) {
		calls := &[]string{}
		jobsWithSeams(t,
			func(Project, Settings, string) (StartResult, error) {
				*calls = append(*calls, "start")
				return StartResult{OK: true}, nil
			},
			func(Project, Settings) error { return nil },
			func(_ Project, _ Settings, opts BuildOptions) (BuildResult, error) {
				*calls = append(*calls, "build")
				if !opts.Quick || opts.Clean {
					t.Errorf("want quick build without clean, got %+v", opts)
				}
				return BuildResult{OK: true}, nil
			},
			func(Project, string) bool { return true },
			func(Project) bool { return false },
		)
		res, err := SmartStart(p, settings, testenv.TempDir(t))
		if err != nil || !res.OK {
			t.Fatalf("SmartStart: %+v %v", res, err)
		}
		if strings.Join(*calls, ",") != "build,start" {
			t.Fatalf("calls = %v", *calls)
		}
	})

	t.Run("missing artifact triggers build", func(t *testing.T) {
		calls := &[]string{}
		jobsWithSeams(t,
			func(Project, Settings, string) (StartResult, error) {
				*calls = append(*calls, "start")
				return StartResult{OK: true}, nil
			},
			func(Project, Settings) error { return nil },
			func(Project, Settings, BuildOptions) (BuildResult, error) {
				*calls = append(*calls, "build")
				return BuildResult{OK: true}, nil
			},
			func(Project, string) bool { return false },
			func(Project) bool { return true },
		)
		if _, err := SmartStart(p, settings, testenv.TempDir(t)); err != nil {
			t.Fatal(err)
		}
		if strings.Join(*calls, ",") != "build,start" {
			t.Fatalf("calls = %v", *calls)
		}
	})

	t.Run("build failure aborts start", func(t *testing.T) {
		calls := &[]string{}
		jobsWithSeams(t,
			func(Project, Settings, string) (StartResult, error) {
				*calls = append(*calls, "start")
				return StartResult{OK: true}, nil
			},
			func(Project, Settings) error { return nil },
			func(Project, Settings, BuildOptions) (BuildResult, error) {
				*calls = append(*calls, "build")
				return BuildResult{}, errors.New("build failed")
			},
			func(Project, string) bool { return true },
			func(Project) bool { return false },
		)
		_, err := SmartStart(p, settings, testenv.TempDir(t))
		if err == nil || !strings.Contains(err.Error(), "build failed") {
			t.Fatalf("want build failure, got %v", err)
		}
		if strings.Join(*calls, ",") != "build" {
			t.Fatalf("calls = %v", *calls)
		}
	})
}

func TestSmartRestartKeepsPort(t *testing.T) {
	p := jobsFixtureProject()
	calls := &[]string{}
	jobsWithSeams(t,
		func(p Project, _ Settings, _ string) (StartResult, error) {
			*calls = append(*calls, "start")
			return StartResult{OK: true, PID: 42}, nil
		},
		func(Project, Settings) error { *calls = append(*calls, "stop"); return nil },
		func(Project, Settings, BuildOptions) (BuildResult, error) {
			*calls = append(*calls, "build")
			return BuildResult{OK: true}, nil
		},
		func(Project, string) bool { return false },
		func(Project) bool { return false },
	)
	res, err := SmartRestart(p, DefaultSettings(), testenv.TempDir(t))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(*calls, ",") != "stop,start" {
		t.Fatalf("calls = %v", *calls)
	}
	if res.Port != 8080 {
		t.Fatalf("port changed: %+v", res)
	}
}

func TestRunJobStatesPersisted(t *testing.T) {
	for _, tc := range []struct {
		action JobAction
		calls  string
	}{
		{JobStart, "start"},
		{JobStop, "stop"},
		{JobRestart, "stop,start"},
		{JobBuild, "build"},
		{JobQuick, "build,start"},
	} {
		t.Run(string(tc.action), func(t *testing.T) {
			calls := jobsNoopSeams(t)
			if tc.action == JobQuick {
				oldStale := jobsStaleFn
				jobsStaleFn = func(Project, string) bool { return true }
				t.Cleanup(func() { jobsStaleFn = oldStale })
			}
			dir := testenv.TempDir(t)
			job := NewJob(tc.action, "demo/app")
			RunJob(job.ID, tc.action, jobsFixtureProject(), DefaultSettings(), dir)
			if strings.Join(*calls, ",") != tc.calls {
				t.Fatalf("calls = %v, want %s", *calls, tc.calls)
			}
			got, err := GetJob(dir, job.ID)
			if err != nil {
				t.Fatal(err)
			}
			if got.Status != JobSucceeded || got.StartedAt == "" || got.FinishedAt == "" {
				t.Fatalf("job not completed: %+v", got)
			}
		})
	}
}

func TestRunJobFailureIsTyped(t *testing.T) {
	jobsWithSeams(t,
		func(Project, Settings, string) (StartResult, error) {
			return StartResult{}, errors.New("console: port 8080 already in use by pid(s) [9]")
		},
		func(Project, Settings) error { return nil },
		func(Project, Settings, BuildOptions) (BuildResult, error) { return BuildResult{OK: true}, nil },
		func(Project, string) bool { return false },
		func(Project) bool { return false },
	)
	dir := testenv.TempDir(t)
	job := NewJob(JobStart, "demo/app")
	RunJob(job.ID, JobStart, jobsFixtureProject(), DefaultSettings(), dir)
	got, err := GetJob(dir, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != JobFailed {
		t.Fatalf("status = %s", got.Status)
	}
	ledger, err := jobsReadLocked(dir)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, rec := range ledger.Jobs {
		if rec.ID == job.ID {
			found = true
			if rec.Error == nil || rec.Error.Code != JobCodePortInUse {
				t.Fatalf("error = %+v", rec.Error)
			}
		}
	}
	if !found {
		t.Fatal("job record missing")
	}
}

func TestStartAllStopAll(t *testing.T) {
	calls := jobsNoopSeams(t)
	dir := testenv.TempDir(t)
	projects := []Project{jobsFixtureProject(), {ID: "demo/other", Mode: ModeWeb}}
	errs := StartAll(projects, DefaultSettings(), dir)
	if len(errs) != 2 || errs[projects[0].ID] != nil || errs[projects[1].ID] != nil {
		t.Fatalf("StartAll: %+v", errs)
	}
	errs = StopAll(projects, DefaultSettings(), dir)
	if len(errs) != 2 || errs[projects[0].ID] != nil || errs[projects[1].ID] != nil {
		t.Fatalf("StopAll: %+v", errs)
	}
	if strings.Join(*calls, ",") != "start,start,stop,stop" {
		t.Fatalf("calls = %v", *calls)
	}
}
