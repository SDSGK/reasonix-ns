package i18n

import (
	"strings"
	"testing"
)

// The quota copy is the line a reader acts on, so every catalogue carries it
// and it names both ways out: paying for more, and asking for less at once.
func TestProviderQuotaCopyInEveryCatalogue(t *testing.T) {
	catalogs := []struct {
		tag   string
		msg   Messages
		topUp string
		load  string
	}{
		{"en", English, "top up", "concurrency"},
		{"zh", Chinese, "充值", "并发"},
		{"zh-TW", ChineseTraditional, "儲值", "並發"},
	}
	for _, c := range catalogs {
		copy := strings.TrimSpace(c.msg.ProviderErrQuotaExceeded)
		if copy == "" {
			t.Errorf("%s: the quota copy is empty", c.tag)
			continue
		}
		for _, want := range []string{c.topUp, c.load} {
			if !strings.Contains(copy, want) {
				t.Errorf("%s: the quota copy does not mention %q: %q", c.tag, want, copy)
			}
		}
		if c.msg.ProviderStatusMessage(402) != c.msg.ProviderErrQuotaExceeded {
			t.Errorf("%s: 402 maps to %q, want the quota copy", c.tag, c.msg.ProviderStatusMessage(402))
		}
		if c.msg.ProviderStatusMessage(429) == c.msg.ProviderErrQuotaExceeded {
			t.Errorf("%s: 429 must not read as a quota failure", c.tag)
		}
	}
}

// The copy must not assert what the host cannot know: the same refusal
// arrives when a provider's concurrency guard trips, so a reader told the
// balance is empty will go and pay for nothing.
func TestProviderQuotaCopyDoesNotAssertAnEmptyBalance(t *testing.T) {
	for _, c := range []struct {
		tag   string
		copy  string
		claim string
	}{
		{"zh", Chinese.ProviderErrQuotaExceeded, "余额不足"},
		{"zh-TW", ChineseTraditional.ProviderErrQuotaExceeded, "餘額不足"},
	} {
		if strings.Contains(c.copy, c.claim) {
			t.Errorf("%s: the quota copy asserts the balance is gone: %q", c.tag, c.copy)
		}
	}
}
