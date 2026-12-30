//go:build windows

package main

import "context"

// Windows has no POSIX kill(pid, 0); the stdin lease remains the liveness
// signal there, and run() does not enable the parent watch on this platform.
func watchParent(context.Context, int, func()) {}
