package schedulerun

import (
	"context"
	"fmt"

	"reasonix/internal/assembly/boot"
	"reasonix/internal/contract/config"
	"reasonix/internal/frontend/automation"
	"reasonix/internal/frontend/clisession"
	"reasonix/internal/session/control"
)

// AutoRunner drives unattended Studio automations. Each trigger builds a fresh
// controller, so every run is a distinct conversation in the Studio session
// tree that desktop and phone both read.
type AutoRunner struct{ Store *automation.Store }

func (r *AutoRunner) Run(ctx context.Context, t automation.Task) {
	ex := r.Store.StartExecution(t)
	status, summary, path := "failed", "", ""
	defer func() {
		if rec := recover(); rec != nil {
			status, summary = "failed", fmt.Sprint(rec)
		}
		r.Store.FinishExecution(ex.ID, status, summary, path)
	}()
	ws := t.Scope
	if ws == "" {
		ws = config.RootsForHome("").Home()
	}
	collector := &automation.Collector{}
	opts := boot.Options{
		Sink:                 collector,
		SessionDir:           clisession.DirFor(ws),
		WorkspaceRoot:        ws,
		HeadlessApprovalMode: control.ToolApprovalYolo,
		SandboxBashOverride:  "off",
	}
	if t.Permission == automation.PermAsk {
		opts.HeadlessApprovalMode = control.ToolApprovalAsk
		opts.SandboxBashOverride = ""
	}
	ctrl, err := boot.Build(ctx, opts)
	if err != nil {
		summary = err.Error()
		return
	}
	defer ctrl.Close()
	leases := control.NewSessionLeaseKeeper()
	defer leases.Release()
	if err := clisession.BindRun(ctrl, leases, nil, ""); err != nil {
		summary = control.SessionInUseMessage(err)
		return
	}
	path = ctrl.SessionPath()
	runCtx, cancel := context.WithTimeout(ctx, automation.RunTimeout)
	defer cancel()
	if err := ctrl.Run(runCtx, automation.UnattendedPrompt(t)); err != nil {
		status, summary = "stopped", err.Error()
		return
	}
	status, summary = "succeeded", collector.Text()
}
