package control

import "strings"

// BindCommitDrafterFactory lets assembly supply a resolver that builds a
// one-shot committer for the ref named at draft time. A nil factory restores
// the boot-time CommitMessenger fallback; the binder is safe on a nil
// controller so callers need no nil check of their own.
func (c *Controller) BindCommitDrafterFactory(f func(modelRef string) CommitDrafter) {
	if c == nil {
		return
	}
	c.commitDrafterFactory = f
}

// commitDrafter picks the drafter for the session model named right now, not
// the entry the controller was built with. A factory that cannot resolve the
// current ref returns nil, which is a fallback to the boot-time messenger, not
// an error: the proposal still carries the staged set and a draft failure.
func (c *Controller) commitDrafter() CommitDrafter {
	if c == nil {
		return nil
	}
	if f := c.commitDrafterFactory; f != nil {
		if ref := strings.TrimSpace(c.modelRef); ref != "" {
			if d := f(ref); d != nil {
				return d
			}
		}
	}
	return c.committer
}
