package tool

import (
	"context"
	"testing"
)

func TestBlockingWaitSinkStartsUnmarked(t *testing.T) {
	_, sink := WithBlockingWaitSink(context.Background())
	if sink.Waited() {
		t.Fatal("a fresh blocking-wait sink is already marked")
	}
}

func TestBlockingWaitSinkNotesAndReads(t *testing.T) {
	ctx, sink := WithBlockingWaitSink(context.Background())
	NoteBlockingWait(ctx)
	if !sink.Waited() {
		t.Fatal("Noting a blocking wait did not mark the sink")
	}
}

func TestBlockingWaitSinkWithoutSinkIsHarmless(t *testing.T) {
	// A wait issued from a headless context has no sink; marking must not panic.
	NoteBlockingWait(context.Background())
}
