package serve

import (
	"fmt"
	"math"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"reasonix/internal/contract/event"
	"reasonix/internal/platform/browser"
	"reasonix/internal/session/control"
	"reasonix/internal/state/sessioninbox"
)

// browserUserInput is one action the person performed directly in the hosted
// browser view while the model also had its virtual pointer there. Coordinates
// are CSS pixels, the same space browser_act steps use.
type browserUserInput struct {
	Tab     string              `json:"tab"`
	Action  string              `json:"action"`
	Key     string              `json:"key,omitempty"`
	X       float64             `json:"x"`
	Y       float64             `json:"y"`
	Element browserInputElement `json:"element"`
	At      string              `json:"at"`
	Repeat  int                 `json:"-"`
}

type browserInputElement struct {
	Tag       string `json:"tag"`
	AriaLabel string `json:"ariaLabel"`
	Text      string `json:"text"`
	Value     string `json:"value"`
}

const (
	browserInputMaxField   = 120 // runes kept from any single element value/label
	browserInputMaxActions = 8   // clauses kept in one steer
	browserInputMaxMessage = 1200
)

// coalesceBrowserUserInputs clips free-form text and folds consecutive actions
// on the same target into one clause, so a burst of typing or repeated clicks
// produces one readable steer instead of a stream of duplicate interrupts.
func coalesceBrowserUserInputs(inputs []browserUserInput) []browserUserInput {
	out := make([]browserUserInput, 0, len(inputs))
	for _, in := range inputs {
		in.Key = clipBrowserInputText(in.Key)
		in.Element.AriaLabel = clipBrowserInputText(in.Element.AriaLabel)
		in.Element.Text = clipBrowserInputText(in.Element.Text)
		in.Element.Value = clipBrowserInputText(in.Element.Value)
		if n := len(out); n > 0 && canCoalesceBrowserInput(out[n-1], in) {
			prev := &out[n-1]
			prev.Repeat++
			if in.Action == "key" {
				prev.Key = in.Key
			} else {
				prev.Element = in.Element
				prev.X, prev.Y = in.X, in.Y
			}
			continue
		}
		in.Repeat = 1
		out = append(out, in)
	}
	return out
}

func canCoalesceBrowserInput(a, b browserUserInput) bool {
	if a.Action != b.Action || a.Tab != b.Tab {
		return false
	}
	if a.Action == "key" {
		return a.Key == b.Key
	}
	if a.Element.AriaLabel != b.Element.AriaLabel ||
		!strings.EqualFold(a.Element.Tag, b.Element.Tag) {
		return false
	}
	if a.Action == "click" && (math.Abs(a.X-b.X) > 8 || math.Abs(a.Y-b.Y) > 8) {
		return false
	}
	return true
}

func isBrowserUserInputAction(action string) bool {
	switch strings.ToLower(strings.TrimSpace(action)) {
	case "click", "mousedown", "input", "type", "fill", "key", "keydown", "press":
		return true
	}
	return false
}

func clipBrowserInputText(s string) string {
	s = strings.TrimSpace(s)
	if utf8.RuneCountInString(s) <= browserInputMaxField {
		return s
	}
	return string([]rune(s)[:browserInputMaxField]) + "…"
}

func clipBrowserInputRunes(s string, limit int) string {
	if utf8.RuneCountInString(s) <= limit {
		return s
	}
	return string([]rune(s)[:limit]) + "…"
}

// formatBrowserUserInputs renders a burst of raw actions as one English line
// the person can read back and the model can act on. The kernel owns this
// wording; a host with its own locale can inject a translated handler instead.
func formatBrowserUserInputs(inputs []browserUserInput) string {
	parts := make([]string, 0, len(inputs))
	for _, in := range inputs {
		parts = append(parts, formatBrowserUserInput(in))
	}
	more := 0
	if len(parts) > browserInputMaxActions {
		more = len(parts) - browserInputMaxActions
		parts = parts[:browserInputMaxActions]
	}
	msg := "User took over the built-in browser: " + strings.Join(parts, "; ")
	if more > 0 {
		msg += fmt.Sprintf(" (+%d more actions)", more)
	}
	msg += ". Continue from the corrected browser state instead of repeating the action."
	return clipBrowserInputRunes(msg, browserInputMaxMessage)
}

func formatBrowserUserInput(in browserUserInput) string {
	var clause string
	switch strings.ToLower(in.Action) {
	case "input", "type", "fill":
		label := browserElementLabel(browserInputElement{Tag: in.Element.Tag, AriaLabel: in.Element.AriaLabel})
		if label == "" {
			label = "the input"
		}
		value := firstNonEmpty(in.Element.Value, in.Element.Text)
		if value == "" {
			clause = "cleared " + label
		} else {
			clause = "set " + label + " to " + quoteBrowserInput(value)
		}
	case "key", "keydown", "press":
		key := firstNonEmpty(in.Key, in.Element.Value, in.Element.Text)
		if key == "" {
			clause = "pressed a key"
		} else {
			clause = "pressed " + quoteBrowserInput(key)
		}
	case "click", "mousedown":
		label := browserElementLabel(in.Element)
		if label == "" {
			label = fmt.Sprintf("at (%d, %d)", int(in.X+.5), int(in.Y+.5))
		}
		clause = "clicked " + label
	default:
		label := browserElementLabel(in.Element)
		if label == "" {
			label = fmt.Sprintf("at (%d, %d)", int(in.X+.5), int(in.Y+.5))
		}
		clause = "interacted with " + label
	}
	if in.Repeat > 1 {
		clause += fmt.Sprintf(" (%d times)", in.Repeat)
	}
	return clause
}

func browserElementLabel(el browserInputElement) string {
	name := firstNonEmpty(el.AriaLabel, el.Text)
	if name != "" {
		tag := strings.ToLower(el.Tag)
		if tag == "" {
			return quoteBrowserInput(name)
		}
		return quoteBrowserInput(name) + " " + tag
	}
	switch strings.ToUpper(el.Tag) {
	case "BUTTON":
		return "the button"
	case "A":
		return "the link"
	case "INPUT":
		return "the input"
	case "TEXTAREA":
		return "the text field"
	case "SELECT":
		return "the dropdown"
	}
	if el.Tag != "" {
		return "the " + strings.ToLower(el.Tag)
	}
	return ""
}

func quoteBrowserInput(s string) string {
	return `“` + strings.TrimSpace(s) + `”`
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if s := strings.TrimSpace(v); s != "" {
			return s
		}
	}
	return ""
}

// handleBrowserUserInputs is the hub's default sink: it finds the session that
// owns the browser tab and leaves a user-visible record there, injecting a
// steer when a turn is running so the model sees the person's correction.
func (h *Hub) handleBrowserUserInputs(inputs []browserUserInput) {
	srv := h.browserUserInputServer(inputs[0].Tab)
	if srv == nil {
		return
	}
	srv.recordBrowserUserInput(formatBrowserUserInputs(inputs))
}

func (h *Hub) browserUserInputServer(tab string) *Server {
	runtimes := h.localRuntimes()
	var running, tabMatch *Server
	for _, rt := range runtimes {
		if rt.Server == nil {
			continue
		}
		api := rt.Server.ctl()
		if api == nil {
			continue
		}
		if api.Running() && running == nil {
			running = rt.Server
		}
		if tab != "" && browserTabHasID(api.BrowserTabs(), tab) {
			tabMatch = rt.Server
		}
	}
	if running != nil {
		return running
	}
	if tabMatch != nil {
		return tabMatch
	}
	for _, rt := range runtimes {
		if rt.Server != nil {
			return rt.Server
		}
	}
	return nil
}

func browserTabHasID(tabs []browser.TabInfo, id string) bool {
	return slices.ContainsFunc(tabs, func(t browser.TabInfo) bool { return t.ID == id })
}

// silentResponseWriter lets the browser-input path reuse enqueueLocked without
// turning a refused steer into an HTTP response.
type silentResponseWriter struct{}

func (silentResponseWriter) Header() http.Header         { return http.Header{} }
func (silentResponseWriter) Write(p []byte) (int, error) { return len(p), nil }
func (silentResponseWriter) WriteHeader(int)             {}

func (s *Server) recordBrowserUserInput(text string) {
	if strings.TrimSpace(text) == "" {
		return
	}
	api := s.ctl()
	if api == nil {
		return
	}
	if api.Running() {
		// Goes through the same durable inbox -> steer path as /inbox/items with
		// intent:steer, attributed to the person who actually moved the pointer.
		s.bindMu.Lock()
		defer s.bindMu.Unlock()
		s.enqueueLocked(silentResponseWriter{}, control.InboxRequest{
			Display: text,
			Raw:     text,
			Submit:  text,
			Source:  "browser-host",
			Intent:  sessioninbox.IntentSteer,
		})
		return
	}
	// No turn to interrupt: leave a visible record in the live session without
	// opening a new model turn.
	if s.bc != nil {
		s.bc.Emit(event.Event{Kind: event.Notice, Level: event.LevelInfo, Text: text})
	}
}
