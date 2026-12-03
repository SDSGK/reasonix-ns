package control

import (
	"context"
	"errors"
	"testing"
	"time"
)

// A side conversation nobody asks anything for is released on its own, so a
// panel the person forgot stops holding a slot against max_side_sessions.
func TestASideConversationIsReleasedAfterItSitsIdle(t *testing.T) {
	side := &fakeSide{}
	c := sideController(t, side)
	id, err := c.side.openOne(0, 40*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := c.side.get(id); !ok {
		t.Fatal("the conversation was not opened")
	}
	waitFor(t, "the idle conversation to be released", func() bool {
		_, ok := c.side.get(id)
		return !ok
	})
	// A question that arrives after the release is told the context is gone,
	// not that no such conversation exists: the difference is what the person
	// is told to do next.
	if _, err := c.AskSide(context.Background(), id, "still there?", nil, nil); !errors.Is(err, ErrSideReleased) {
		t.Fatalf("AskSide after the release = %v, want ErrSideReleased", err)
	}
}

// A question keeps the conversation alive: the idle window counts from the
// last thing it did, not from when it was opened.
func TestAQuestionPostponesTheRelease(t *testing.T) {
	side := &fakeSide{}
	c := sideController(t, side)
	id, err := c.side.openOne(0, 300*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	for range 3 {
		time.Sleep(100 * time.Millisecond)
		if _, err := c.AskSide(context.Background(), id, "still there?", nil, nil); err != nil {
			t.Fatalf("AskSide = %v, want the conversation to still be open", err)
		}
	}
	if _, ok := c.side.get(id); !ok {
		t.Fatal("a conversation that was asked something was released")
	}
}

// The release is a property of the conversation's own idleness, so a closed
// one is gone at once and stays gone.
func TestAClosedSideConversationIsNotRememberedAsReleased(t *testing.T) {
	c := sideController(t, &fakeSide{})
	id, err := c.side.openOne(0, 0)
	if err != nil {
		t.Fatal(err)
	}
	c.side.close(id)
	if _, err := c.AskSide(context.Background(), id, "again?", nil, nil); !errors.Is(err, ErrSideUnknown) {
		t.Fatalf("AskSide after a close = %v, want ErrSideUnknown", err)
	}
}
