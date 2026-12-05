package control

import (
	"context"
	"log/slog"
	"strings"
	"sync/atomic"
	"time"

	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/model/boundedllm"
	"reasonix/internal/state/projectwiki"
)

// writeWikiNarrative tells the project what it is, when the session ends.
// It runs behind the teardown: the window does not wait for a model, and a
// failure leaves the narrative that is already there alone.
func (c *Controller) writeWikiNarrative() {
	if c == nil || c.wikiNarrator == nil || c.wiki == nil {
		return
	}
	if !c.wiki.enabled.Load() {
		return
	}
	root := c.wiki.root
	if strings.TrimSpace(root) == "" {
		return
	}
	go c.wikiNarrator.rewrite(root)
}

// projectWikiNarrator tells a project what it is, once per session: the scan
// reads the tree, and only a model can say what the tree is for.
type projectWikiNarrator struct {
	resolver provider.Resolver
	modelRef string
	sink     event.Sink
	// written says the narrative has been attempted, so a session that is torn
	// down twice does not pay for the call twice.
	written atomic.Bool
}

// narrativeTimeout bounds the call: a session closing must not wait on it.
const narrativeTimeout = 30 * time.Second

// rewrite tells the project what it is. A failure leaves the version that is
// there alone: a stale narrative is better than none.
func (n *projectWikiNarrator) rewrite(root string) {
	if n == nil || n.resolver == nil || strings.TrimSpace(root) == "" {
		return
	}
	if !n.written.CompareAndSwap(false, true) {
		return
	}
	facts, ok, err := projectwiki.Load(root)
	if err != nil || !ok {
		return
	}
	prov, err := n.resolver.Resolve(provider.Selection{Ref: n.modelRef})
	if err != nil || prov == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), narrativeTimeout)
	defer cancel()
	answer, err := boundedllm.Call(ctx, boundedllm.Config{
		Provider:       prov,
		ModelRef:       n.modelRef,
		Sink:           n.sink,
		UsageSource:    event.UsageSourceWikiNarrative,
		Timeout:        narrativeTimeout,
		MaxTokens:      1024,
		MaxOutputBytes: 4 * 1024,
		MaxSystemBytes: 4 * 1024,
		MaxTotalBytes:  4*1024 + projectwiki.NarrativeEvidenceLimit,
	}, projectwiki.NarrativeSystem, projectwiki.NarrativeEvidence(root, facts))
	if err != nil {
		slog.Warn("control: write project wiki narrative", "root", root, "err", err)
		return
	}
	summary := projectwiki.NarrativeSummary(answer)
	if summary == "" {
		return
	}
	if _, err := projectwiki.UpdateSummary(root, summary); err != nil {
		slog.Warn("control: save project wiki narrative", "root", root, "err", err)
	}
}
