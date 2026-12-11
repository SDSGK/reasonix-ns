package tool

import (
	"context"
	"testing"
)

func TestWaitPhaseReporterCarriesThePair(t *testing.T) {
	var began, ended int
	ctx := WithWaitPhaseReporter(context.Background(), func() { began++ }, func() { ended++ })
	onBlock, onUnblock := WaitPhaseReporterFrom(ctx)
	if onBlock == nil || onUnblock == nil {
		t.Fatal("the installed reporter did not come back")
	}
	onBlock()
	onUnblock()
	if began != 1 || ended != 1 {
		t.Fatalf("callbacks = (%d, %d), want (1, 1)", began, ended)
	}
}

func TestWaitPhaseReporterAbsentIsHarmless(t *testing.T) {
	onBlock, onUnblock := WaitPhaseReporterFrom(context.Background())
	if onBlock != nil || onUnblock != nil {
		t.Fatal("a context with no reporter returned callbacks")
	}
	//nolint:staticcheck // the nil context is the case under test.
	onBlock, onUnblock = WaitPhaseReporterFrom(nil)
	if onBlock != nil || onUnblock != nil {
		t.Fatal("a nil context returned callbacks")
	}
}
