package schedulerun

import (
	"context"
	"fmt"
	"log/slog"

	"reasonix/internal/assembly/boot"
	"reasonix/internal/frontend/clisession"
	"reasonix/internal/session/control"
	"reasonix/internal/state/automation"
	"reasonix/internal/state/sessionstore"
)

// AutoRunner drives unattended Studio automations. Each trigger builds a fresh
// controller, so every run is a distinct conversation in the Studio session
// tree that desktop and phone both read.
type AutoRunner struct{ Store *automation.Store }

// runWorkspace is where a triggered task runs: its explicit scope, or the
// automations folder under the state root when no project was chosen.
func runWorkspace(t automation.Task) (string, error) {
	if t.Scope != "" {
		return t.Scope, nil
	}
	return automation.DefaultWorkspace()
}

func (r *AutoRunner) Run(ctx context.Context, t automation.Task) {
	ex := r.Store.StartExecution(t)
	status, summary, path := "failed", "", ""
	defer func() {
		if rec := recover(); rec != nil {
			status, summary = "failed", fmt.Sprint(rec)
		}
		r.Store.FinishExecution(ex.ID, status, summary, path)
	}()
	ws, err := runWorkspace(t)
	if err != nil {
		summary = err.Error()
		return
	}
	collector := &automation.Collector{}
	mode := control.ToolApprovalYolo
	if t.Permission == automation.PermAsk {
		mode = control.ToolApprovalAsk
	}
	opts := boot.Options{
		Sink:                 collector,
		SessionDir:           clisession.DirFor(ws),
		WorkspaceRoot:        ws,
		HeadlessApprovalMode: mode,
		SandboxBashOverride:  "off",
	}
	if t.Permission == automation.PermAsk {
		opts.SandboxBashOverride = ""
	}
	ctrl, err := boot.Build(ctx, opts)
	if err != nil {
		summary = err.Error()
		return
	}
	defer ctrl.Close()
	// The build wires the headless gate; mirror the mode on the controller too
	// so its reported posture and recovery decisions match the task's permission.
	ctrl.ApplyHeadlessApprovalMode(mode)
	leases := control.NewSessionLeaseKeeper()
	defer leases.Release()
	if err := clisession.BindRun(ctrl, leases, nil, ""); err != nil {
		summary = control.SessionInUseMessage(err)
		return
	}
	path = ctrl.SessionPath()
	if err := sessionstore.SetSessionApprovalMode(path, mode); err != nil {
		slog.Warn("automation: save session approval mode", "path", path, "err", err)
	}
	runCtx, cancel := context.WithTimeout(ctx, automation.RunTimeout)
	defer cancel()
	if err := ctrl.Run(runCtx, automation.UnattendedPrompt(t)); err != nil {
		status, summary = "stopped", err.Error()
		return
	}
	status, summary = "succeeded", collector.Text()
}
