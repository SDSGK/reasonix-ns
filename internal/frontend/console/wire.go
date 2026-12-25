package console

// Wire types the desktop frontend consumes. They mirror
// project-console/web/src/types.ts so the React port reuses the same mental
// model; configuration types live in store.go.

// ProjectState is the lifecycle of a launched project.
type ProjectState string

const (
	StateStopped  ProjectState = "stopped"
	StateStarting ProjectState = "starting"
	StateRunning  ProjectState = "running"
	StateConflict ProjectState = "conflict"
)

// ProjectType is how a project is implemented and therefore how it launches.
type ProjectType string

const (
	TypeBoot      ProjectType = "boot"
	TypeTomcat    ProjectType = "tomcat"
	TypeLib       ProjectType = "lib"
	TypeAggregate ProjectType = "aggregate"
	TypeUnknown   ProjectType = "unknown"
	TypeWeb       ProjectType = "web"
	TypeWebRoot   ProjectType = "webroot"
	// Composite-workspace flavours. A workspace often holds several sibling
	// projects (front end, back end, client); these types name what each one
	// is so the galaxy can tell them apart. They all launch through ModeWeb
	// (npm run dev), so they do not change the start/stop dispatch.
	TypeFrontend ProjectType = "frontend"
	TypeBackend  ProjectType = "backend"
	TypeClient   ProjectType = "client"
	TypeUniApp   ProjectType = "uniapp"
	TypeElectron ProjectType = "electron"
)

// ProjectMode is a concrete launch mode; empty means not runnable.
type ProjectMode string

const (
	ModeTomcat  ProjectMode = "tomcat"
	ModeBoot    ProjectMode = "boot"
	ModeWeb     ProjectMode = "web"
	ModeWebRoot ProjectMode = "webroot"
)

// ProjectSource distinguishes the two kinds of "project" the galaxy shows.
// Console projects are scanned Java/Vite projects; workspaces are Reasonix
// folders that own sessions. The frontend groups by this field.
type ProjectSource string

const (
	SourceConsole   ProjectSource = "console"
	SourceWorkspace ProjectSource = "workspace"
)

// Status is the live process state of a project.
type Status struct {
	State     ProjectState `json:"state"`
	PID       *int         `json:"pid,omitempty"`
	Listening bool         `json:"listening"`
	Owners    []int        `json:"owners,omitempty"`
	Since     string       `json:"since,omitempty"`
	// ExternalMatch says a foreign listener on this port answered with this
	// project's own name: the project is running outside the console.
	ExternalMatch bool `json:"externalMatch,omitempty"`
}

// BuildState is the last compile outcome and whether sources moved since.
type BuildState struct {
	Running       bool   `json:"running"`
	StartedAt     string `json:"startedAt,omitempty"`
	FinishedAt    string `json:"finishedAt,omitempty"`
	Success       *bool  `json:"success,omitempty"`
	ExitCode      *int   `json:"exitCode,omitempty"`
	Stale         bool   `json:"stale,omitempty"`
	BuiltAt       string `json:"builtAt,omitempty"`
	NewestSource  string `json:"newestSourceAt,omitempty"`
	LastSuccessAt string `json:"lastSuccessAt,omitempty"`
}

// UsageView is the usage counters exposed to the frontend.
type UsageView struct {
	Count  int     `json:"count"`
	LastAt string  `json:"lastAt,omitempty"`
	Score  float64 `json:"score,omitempty"`
}

// HeapUsage is a JVM heap sample.
type HeapUsage struct {
	UsedMb    float64 `json:"usedMb"`
	Committed float64 `json:"committedMb"`
	MetaUsed  float64 `json:"metaUsedMb"`
	MetaMax   float64 `json:"metaMaxMb"`
	GCCount   int64   `json:"gcCount"`
}

// MetricsHistory holds recent samples for the three trend lines.
type MetricsHistory struct {
	CPU  []*float64 `json:"cpu"`
	RSS  []*float64 `json:"rss"`
	Heap []*float64 `json:"heap"`
}

// Metrics is a live telemetry sample for one project process.
type Metrics struct {
	PID        int            `json:"pid"`
	CPUPercent *float64       `json:"cpuPercent,omitempty"`
	RSSMb      *float64       `json:"rssMb,omitempty"`
	Threads    *int           `json:"threads,omitempty"`
	UptimeSec  *int64         `json:"uptimeSec,omitempty"`
	Heap       *HeapUsage     `json:"heap,omitempty"`
	History    MetricsHistory `json:"history"`
}

// StaticSyncState describes the optional static-file hot-sync feature.
type StaticSyncState struct {
	Enabled         bool   `json:"enabled"`
	Available       bool   `json:"available"`
	Watching        bool   `json:"watching"`
	Polling         bool   `json:"polling"`
	RestartRequired bool   `json:"restartRequired"`
	Reason          string `json:"reason,omitempty"`
	LastSyncedAt    string `json:"lastSyncedAt,omitempty"`
	LastFile        string `json:"lastFile,omitempty"`
	SyncedCount     int    `json:"syncedCount"`
	Error           string `json:"error,omitempty"`
}

// AppInfo carries the derived runtime identity of a Java project.
type AppInfo struct {
	Port        *int   `json:"port,omitempty"`
	ContextPath string `json:"contextPath,omitempty"`
	Profile     string `json:"profile,omitempty"`
	Source      string `json:"source,omitempty"`
}

// WebInfo carries Vite project specifics.
type WebInfo struct {
	Port        *int   `json:"port,omitempty"`
	DevScript   string `json:"devScript"`
	BuildScript string `json:"buildScript"`
	Name        string `json:"name"`
	// RunScripts lists every npm script that looks like a dev server, so a
	// project with dev/test/prod environments can be started in the right one.
	RunScripts []string `json:"runScripts,omitempty"`
	// PackageManager is the detected runner (npm/pnpm/bun/yarn/cnpm). It comes
	// from package.json's packageManager field or the lock file, and decides
	// which command launches the dev script.
	PackageManager string `json:"packageManager,omitempty"`
}

// LegacyInfo carries traditional WebRoot project specifics.
type LegacyInfo struct {
	WebRoot      string `json:"webRoot"`
	SourceDir    string `json:"sourceDir,omitempty"`
	ConfDir      string `json:"confDir,omitempty"`
	ClassesReady bool   `json:"classesReady"`
	LibCount     int    `json:"libCount"`
}

// Project is the full view of one star in the galaxy.
type Project struct {
	ID         string        `json:"id"`
	Source     ProjectSource `json:"source"`
	Group      string        `json:"group"`
	FolderID   string        `json:"folderId,omitempty"`
	FolderPath string        `json:"folderPath,omitempty"`
	Rel        string        `json:"rel,omitempty"`
	Name       string        `json:"name"`
	Dir        string        `json:"dir"`
	Type       ProjectType   `json:"type"`
	// Flavor is the finer classification of a project (frontend/backend/client,
	// uni-app, electron) shown in the galaxy. Type remains the launch category
	// (boot/web/...); Flavor never changes how a project starts.
	Flavor           ProjectType     `json:"flavor,omitempty"`
	Runnable         bool            `json:"runnable"`
	Enabled          bool            `json:"enabled"`
	Mode             ProjectMode     `json:"mode,omitempty"`
	Port             *int            `json:"port,omitempty"`
	ContextPath      string          `json:"contextPath,omitempty"`
	JDK              string          `json:"jdk,omitempty"`
	JDKHome          string          `json:"jdkHome,omitempty"`
	Xmx              string          `json:"xmx,omitempty"`
	Xms              string          `json:"xms,omitempty"`
	VMArgs           string          `json:"vmArgs,omitempty"`
	ProgramArgs      string          `json:"programArgs,omitempty"`
	BuildArgs        string          `json:"buildArgs,omitempty"`
	BuildScript      string          `json:"buildScript,omitempty"`
	Notes            string          `json:"notes,omitempty"`
	WorkspaceRoot    string          `json:"workspaceRoot,omitempty"`
	PreLaunchCommand string          `json:"preLaunchCommand,omitempty"`
	URL              string          `json:"url,omitempty"`
	Warnings         []string        `json:"warnings,omitempty"`
	DependsOn        []string        `json:"dependsOn,omitempty"`
	App              AppInfo         `json:"app"`
	Web              *WebInfo        `json:"web,omitempty"`
	Legacy           *LegacyInfo     `json:"legacy,omitempty"`
	Usage            UsageView       `json:"usage"`
	Status           Status          `json:"status"`
	Build            BuildState      `json:"build"`
	Metrics          *Metrics        `json:"metrics,omitempty"`
	StaticSync       StaticSyncState `json:"staticSyncState"`
}

// JobAction is an asynchronous console operation.
type JobAction string

const (
	JobStart   JobAction = "start"
	JobStop    JobAction = "stop"
	JobRestart JobAction = "restart"
	JobBuild   JobAction = "build"
	JobQuick   JobAction = "quick"
)

// JobStatus is the lifecycle of an async job.
type JobStatus string

const (
	JobQueued    JobStatus = "queued"
	JobRunning   JobStatus = "running"
	JobSucceeded JobStatus = "succeeded"
	JobFailed    JobStatus = "failed"
	JobCancelled JobStatus = "cancelled"
)

// Job is one async operation in the persisted ledger.
type Job struct {
	ID         string    `json:"id"`
	ProjectID  string    `json:"projectId"`
	Action     JobAction `json:"action"`
	Status     JobStatus `json:"status"`
	CreatedAt  string    `json:"createdAt"`
	StartedAt  string    `json:"startedAt,omitempty"`
	FinishedAt string    `json:"finishedAt,omitempty"`
	Cancelable bool      `json:"cancelable"`
}

// FlightEvent is a visible state change shown in the flight log.
type FlightEvent struct {
	ID        int64  `json:"id"`
	T         int64  `json:"t"`
	Kind      string `json:"kind"`
	Text      string `json:"text"`
	ProjectID string `json:"projectId,omitempty"`
}

// ProjectsView is the response the galaxy page loads. Workspaces and console
// projects arrive together; the frontend groups by Source.
type ProjectsView struct {
	Projects  []Project      `json:"projects"`
	Warnings  []string       `json:"warnings,omitempty"`
	JobCounts map[string]int `json:"jobCounts,omitempty"`
}
