package usecap_test

import (
	"strings"
	"testing"

	"reasonix/internal/assembly/boot"
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/usecap"
	_ "reasonix/internal/tools/builtin"
)

// A tool the provider schema does not carry is a tool the model cannot call
// by name. The index in use_capability's description is how it learns that
// the tool exists at all - so a hidden tool that is neither indexed nor
// written down as an exception is a tool nobody can reach.
//
// The surface is the one the kernel gives the provider: the built-ins it
// always shows - the shared core and the host-control tools. A tool that is
// hidden only under some configuration (the desktop tools, the ones a config
// asks for) is hidden under the others, and has to be indexed for the same
// reason.
func TestEveryHiddenToolIsIndexedOrWrittenDownAsAnException(t *testing.T) {
	reg := tool.NewRegistry()
	for _, tl := range tool.Builtins() {
		reg.Add(tl)
	}
	reg.SetProviderVisibleTools(boot.UnifiedProviderToolNames())

	indexed := map[string]bool{}
	for _, name := range usecap.DeferredIndexTools() {
		indexed[name] = true
	}
	exceptions := usecap.DeferredIndexExceptions()

	for _, name := range reg.Names() {
		if reg.ProviderVisible(name) || indexed[name] {
			continue
		}
		if reason, ok := exceptions[name]; ok {
			if strings.TrimSpace(reason) == "" {
				t.Errorf("tool %q is excepted from the index without saying why", name)
			}
			continue
		}
		t.Errorf("tool %q is hidden from the provider and named by neither the index nor an exception: a model cannot find it", name)
	}
}

// An exception that names a tool the kernel no longer has is a stale line
// that reads as if the tool were still here.
func TestNoExceptionNamesAToolThatIsGone(t *testing.T) {
	reg := tool.NewRegistry()
	for _, tl := range tool.Builtins() {
		reg.Add(tl)
	}
	for name := range usecap.DeferredIndexExceptions() {
		if _, ok := reg.Get(name); !ok {
			t.Errorf("the exception for %q names a tool that is not registered", name)
		}
	}
}

// The index and the exceptions must not both claim a tool: one of them is
// then doing nothing.
func TestNoToolIsBothIndexedAndExcepted(t *testing.T) {
	indexed := map[string]bool{}
	for _, name := range usecap.DeferredIndexTools() {
		indexed[name] = true
	}
	for name := range usecap.DeferredIndexExceptions() {
		if indexed[name] {
			t.Errorf("tool %q is both indexed and excepted", name)
		}
	}
}
