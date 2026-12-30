package automation

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	"reasonix/internal/contract/event"
)

// Runner drives one unattended task to completion in its own conversation.
type Runner interface {
	Run(ctx context.Context, t Task)
}

func unattendedPrompt(t Task) string {
	rules := "小问题或可从上下文推断的选项直接采用默认第一项并持续推进，不要向用户提问。"
	if t.Unattended == AutoStop {
		rules = "遇到任何需要确认的选择就停下并说明原因，不要自行决定。"
	}
	return fmt.Sprintf("这是无人值守的定时任务「%s」。%s\n遇到高风险操作、覆盖范围外的写入或关键决策时主动停下，并在最终回复写清原因。\n\n任务：\n%s", t.Name, rules, t.Prompt)
}

// UnattendedPrompt is exported for the frontend runner that builds the session.
func UnattendedPrompt(t Task) string { return unattendedPrompt(t) }

// Collector captures the final assistant message of a headless run.
type Collector struct {
	mu   sync.Mutex
	last string
}

func (c *Collector) Emit(e event.Event) {
	if e.Kind == event.Message && strings.TrimSpace(e.Text) != "" {
		c.mu.Lock()
		c.last = e.Text
		c.mu.Unlock()
	}
}

func (c *Collector) Text() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.last
}

// RunTimeout bounds one unattended task.
const RunTimeout = 30 * time.Minute
