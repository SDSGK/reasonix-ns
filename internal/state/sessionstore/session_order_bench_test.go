package sessionstore

import (
	"testing"

	"reasonix/internal/base/testenv"
)

func BenchmarkColdSessionOrder(b *testing.B) {
	b.Run("full", func(b *testing.B) {
		dir := testenv.TempDir(b)
		writeSessions(b, dir, 1500)
		for b.Loop() {
			rows, err := ListSessionOrder(dir)
			if err != nil || len(rows) != 1500 {
				b.Fatalf("rows=%d err=%v", len(rows), err)
			}
		}
	})
	b.Run("window50", func(b *testing.B) {
		dir := testenv.TempDir(b)
		writeSessions(b, dir, 1500)
		for b.Loop() {
			rows, complete, err := ListSessionOrderWindow(dir, 50)
			if err != nil || len(rows) != 50 || complete {
				b.Fatalf("rows=%d complete=%v err=%v", len(rows), complete, err)
			}
		}
	})
}
