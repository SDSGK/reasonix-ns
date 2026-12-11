package evidence

import (
	"testing"
)

func shellReceipt(command string, output int) Receipt {
	return Receipt{ToolName: "bash", Command: command, Success: true, OutputBytes: output}
}

func TestEffectWatchVaryingEchoIsNoEffect(t *testing.T) {
	w := NewEffectWatch()
	for _, cmd := range []string{"echo step 1", "echo step 2", `echo "doing it"`, "printf 'x %s' 3"} {
		if w.RoundHadEffect([]Receipt{shellReceipt(cmd, 12)}) {
			t.Fatalf("%q counted as an effect", cmd)
		}
	}
}

// Reading is not progress. A run that opens file after file has changed
// nothing and learned nothing the host can see, so those rounds must not
// reset the stall counter — otherwise a read-only loop is invisible to the
// watch that exists to catch it.
func TestEffectWatchReadsAreNotEffects(t *testing.T) {
	w := NewEffectWatch()
	for _, cmd := range []string{
		"cat a.go",
		"cat a.go | head -n 20",
		"sed -n 1,5p a.go",
		"grep -n foo b.go",
		"ls -R internal/",
	} {
		if w.RoundHadEffect([]Receipt{shellReceipt(cmd, 40)}) {
			t.Fatalf("reading with %q counted as an effect", cmd)
		}
	}
}

// The same holds for a tool that only fetches: a URL read is a read.
func TestEffectWatchReadToolRequestsAreNotEffects(t *testing.T) {
	w := NewEffectWatch()
	read := func(url string) Receipt {
		return Receipt{ToolName: "web_fetch", Args: []byte(`{"url":"` + url + `"}`), Success: true, Read: true, OutputBytes: 100}
	}
	for _, u := range []string{"https://a.example", "https://b.example"} {
		if w.RoundHadEffect([]Receipt{read(u)}) {
			t.Fatalf("fetching %s counted as an effect", u)
		}
	}
}

// What does count is a change the host can point at.
func TestEffectWatchStateAndDelegation(t *testing.T) {
	cases := []Receipt{
		{ToolName: "write_file", Success: true, Write: true},
		{ToolName: "bash", Command: "make gen", Success: true, Mutation: true},
		{ToolName: "complete_step", Success: true, StepProof: true},
		{ToolName: "spawn_agents", Success: true, OutputBytes: 10},
	}
	for _, r := range cases {
		if !NewEffectWatch().RoundHadEffect([]Receipt{r}) {
			t.Fatalf("%+v was not an effect", r)
		}
	}
	if NewEffectWatch().RoundHadEffect([]Receipt{{ToolName: "write_file", Write: true}}) {
		t.Fatal("a failed write counted as an effect")
	}
}

func TestEffectWatchCheckMovingIsAnEffectRepeatingIsNot(t *testing.T) {
	code := func(n int) *int { return &n }
	run := func(exit int) Receipt {
		return Receipt{ToolName: "bash", Command: "go test ./...", Success: exit == 0, ExitCode: code(exit), OutputBytes: 30}
	}
	w := NewEffectWatch()
	if w.RoundHadEffect([]Receipt{run(1)}) {
		t.Fatal("the first run of a check is a baseline, not a change")
	}
	if w.RoundHadEffect([]Receipt{run(1)}) {
		t.Fatal("a check failing the same way again counted as an effect")
	}
	if !w.RoundHadEffect([]Receipt{run(0)}) {
		t.Fatal("a check turning green was not an effect")
	}
}

// A run that reads and reads and finally writes is one that made progress;
// the watch must not have lost the write behind the reads that preceded it.
func TestEffectWatchAWriteAfterReadsStillCounts(t *testing.T) {
	w := NewEffectWatch()
	if w.RoundHadEffect([]Receipt{shellReceipt("cat a.go", 40)}) {
		t.Fatal("the read was an effect")
	}
	if !w.RoundHadEffect([]Receipt{{ToolName: "edit_file", Success: true, Write: true}}) {
		t.Fatal("the write was not an effect")
	}
}

// A genuine blocking wait holds the turn without mutating anything, so on the
// round axis alone it looks idle. It must be recognized as a blocking wait —
// but deliberately NOT as an effect, so it does not reset the token baseline.
func TestHadBlockingWait(t *testing.T) {
	wait := Receipt{ToolName: "wait", Success: true, Read: true, Waiting: true, OutputBytes: 40}
	if !HadBlockingWait([]Receipt{wait}) {
		t.Fatal("a blocking wait was not recognized")
	}
	// The whole point of a separate signal: RoundHadEffect must stay false so
	// the token backstop still sees the context this round added.
	if NewEffectWatch().RoundHadEffect([]Receipt{wait}) {
		t.Fatal("a blocking wait reset the effect/token baseline")
	}
}

// A wait that did not actually hold the turn (no jobs, or a job already done)
// is an ordinary read and is not exempt. Only a real block counts; otherwise a
// model could spam instant waits to defeat the stall watch.
func TestHadBlockingWaitIgnoresNonBlockingWait(t *testing.T) {
	wait := Receipt{ToolName: "wait", Success: true, Read: true, Waiting: false, OutputBytes: 40}
	if HadBlockingWait([]Receipt{wait}) {
		t.Fatal("a non-blocking wait was recognized as blocking")
	}
}

// A failed wait is not a blocking wait even if it once held the turn.
func TestHadBlockingWaitIgnoresFailedWait(t *testing.T) {
	wait := Receipt{ToolName: "wait", Success: false, Read: true, Waiting: true}
	if HadBlockingWait([]Receipt{wait}) {
		t.Fatal("a failed wait was recognized as a blocking wait")
	}
}
