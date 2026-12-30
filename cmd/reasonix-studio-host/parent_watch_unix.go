//go:build !windows

package main

import (
	"context"
	"log/slog"
	"syscall"
	"time"
)

// watchParent is the fallback liveness signal when the stdin lease fd is
// invalidated (EBADF) while the shell is still alive. It only ends the host
// once the shell's PID is genuinely gone.
func watchParent(ctx context.Context, pid int, stop func()) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			err := syscall.Kill(pid, 0)
			if err == syscall.ESRCH {
				slog.Warn("host: parent process gone; draining", "parent_pid", pid)
				stop()
				return
			}
			if err != nil && err != syscall.EPERM {
				slog.Warn("host: parent liveness probe failed", "parent_pid", pid, "err", err)
			}
		}
	}
}
