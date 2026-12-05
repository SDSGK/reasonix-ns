package control

import (
	"log/slog"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"reasonix/internal/base/nilutil"
	"reasonix/internal/contract/event"
	"reasonix/internal/state/projectwiki"
)

// projectWikiManager hands the model the project's wiki on a turn: the
// map of what the project is — its stack, its dependencies, its shape —
// so a new session starts from what the host already walked instead of
// scanning the same tree again.
type projectWikiManager struct {
	root string
	// enabled is read on every turn and written when the user flips the
	// switch, so it is atomic rather than a field under the cache lock.
	enabled atomic.Bool
	debt    projectionDebt
	// auto paces the automatic rescan of a project that moved on; nil when
	// there is no project root to rescan.
	auto *projectwiki.AutoRefresh

	mu      sync.Mutex
	stamp   string
	block   string
	present bool
	// stale says the project moved on since the wiki was scanned, which the
	// block the model reads has to admit.
	stale bool
	// facts are what the block was rendered from: the map the model was
	// handed, kept so the reader can be told the same thing.
	facts projectwiki.Facts
	// pending is the injection the current turn carries, waiting to be
	// reported to the reader. It is set when a block is owed and cleared
	// once it has been announced.
	pending *event.ProjectWikiInjection
}

// projectWikiClearedBlock replaces a wiki that was there and is gone. Silence
// would leave the model holding the old map as if it were current, which is
// the failure a deleted or regenerated wiki is most likely to cause.
const projectWikiClearedBlock = "此项目的项目 Wiki 已不存在，先前提供的项目基础信息不再有效；需要时请自行扫描当前项目。"

// newProjectWikiManager builds the manager for one session's workspace. It
// returns a pointer because the manager holds a lock and an atomic flag: a
// copied manager would be a second, silently diverging truth about what the
// model has been told.
func newProjectWikiManager(root string, enabled bool) *projectWikiManager {
	m := &projectWikiManager{root: strings.TrimSpace(root)}
	if m.root != "" {
		m.auto = projectwiki.NewAutoRefresh(m.root, time.Now)
	}
	m.enabled.Store(enabled)
	return m
}

// setEnabled turns the injection on or off for this session.
func (m *projectWikiManager) setEnabled(on bool) {
	if m == nil {
		return
	}
	m.enabled.Store(on)
}

// owedBlock returns the wiki block when the model does not already have these
// bytes. It rediscovers from disk each turn rather than reading a snapshot:
// a wiki rewritten past this process is still the current one, and nothing
// announces it.
func (m *projectWikiManager) owedBlock() string {
	if m == nil || !m.enabled.Load() || m.root == "" {
		return ""
	}
	m.rescanIfDue()
	block := m.current()
	if block == "" {
		return ""
	}
	owed := m.debt.owed(projectWikiTag, block)
	if owed == "" {
		// The model already holds these bytes: nothing was handed over this
		// turn, so there is nothing to report.
		return ""
	}
	m.noteInjection()
	return owed
}

// rescanIfDue lets a wiki whose project moved on catch up, at the pace the
// debounce and the interval allow. A turn is the idle moment, so nothing runs
// behind a session that has ended.
func (m *projectWikiManager) rescanIfDue() {
	if _, _, err := m.auto.Run(); err != nil {
		slog.Warn("control: refresh project wiki", "root", m.root, "err", err)
	}
}

// noteInjection records that this turn is carrying the wiki to the model, so
// the reader can be told what was handed over. The map is kept rather than the
// rendered block: the reader wants the same facts the model was given, not the
// markup wrapped around them.
func (m *projectWikiManager) noteInjection() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.pending = &event.ProjectWikiInjection{
		Project:      projectName(m.facts),
		Summary:      m.facts.Summary,
		Stack:        strings.Join(m.facts.Languages, " / "),
		Languages:    m.facts.Languages,
		Dependencies: len(m.facts.Dependencies),
		Entrypoints:  m.facts.Entrypoints,
	}
}

// takeInjection hands over the recorded injection and forgets it: the reader
// is told once, and a turn that carries no wiki has nothing to tell.
func (m *projectWikiManager) takeInjection() (event.ProjectWikiInjection, bool) {
	if m == nil {
		return event.ProjectWikiInjection{}, false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.pending == nil {
		return event.ProjectWikiInjection{}, false
	}
	p := *m.pending
	m.pending = nil
	return p, true
}

// clearPending drops a recorded injection that was never sent: a composition
// that was abandoned, or a preview that told the model nothing.
func (m *projectWikiManager) clearPending() {
	if m == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.pending = nil
}

// projectName is the project's own name, which is its directory's: the path
// is what the machine knows it by, the name is what a person does.
func projectName(facts projectwiki.Facts) string {
	name := filepath.Base(facts.ProjectRoot)
	if name == "" || name == "." {
		return "project"
	}
	return name
}

// announceWikiInjection tells the reader what the project's wiki put in
// front of the model. An injection the user cannot see is a map they did
// not know their session was carrying: the model's answers would come
// from it and the person would have no idea why.
func (c *Controller) announceWikiInjection(input string) {
	if !strings.Contains(input, "<"+projectWikiTag+">") {
		// The turn that went to the model carried no wiki: whatever was
		// recorded belongs to a composition that was never sent.
		c.wiki.clearPending()
		return
	}
	p, ok := c.wiki.takeInjection()
	if !ok {
		return
	}
	if nilutil.IsNil(c.sink) {
		return
	}
	c.sink.Emit(event.Event{
		Kind:   event.Notice,
		Level:  event.LevelInfo,
		Code:   event.NoticeCodeProjectWikiInjected,
		Text:   "project wiki injected",
		Detail: p.Encode(),
	})
}

// current renders the block, re-reading only when the wiki file changed.
func (m *projectWikiManager) current() string {
	stamp := projectwiki.MetaStamp(m.root)
	if stamp == "" {
		return m.cleared()
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if stamp != m.stamp || !m.present {
		facts, ok, err := projectwiki.Load(m.root)
		if err != nil || !ok {
			m.stamp, m.block, m.present, m.stale = stamp, "", false, false
			return ""
		}
		m.stamp, m.present, m.facts = stamp, true, facts
	}
	// The project may have moved on while the wiki file did not, so staleness
	// is asked of the project rather than of the file's timestamp.
	stale := projectwiki.Stale(m.root, m.facts)
	if stale != m.stale || m.block == "" {
		m.stale, m.block = stale, projectwiki.BlockFor(m.facts, stale)
	}
	if stale {
		m.auto.Note()
	}
	return m.block
}

// cleared reports a wiki that disappeared, once.
func (m *projectWikiManager) cleared() string {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.present {
		return ""
	}
	m.stamp, m.block, m.present, m.stale = "", "", false, false
	return projectWikiClearedBlock
}
