package control

import (
	"strings"
	"testing"

	"reasonix/internal/base/i18n"
	"reasonix/internal/contract/provider"
)

// The body MiniMax sends when its allowance is gone: a sentence that asks
// the reader to retry, a type that says what actually happened, and the
// request id support looks the call up by.
const quotaBody = `{"error":{"message":"M3.1-Flash: Internal server error. Please retry your request.","type":"insufficient_balance_error"},"base_resp":{"status_code":2067,"status_msg":"当前已达到 Token Plan 用量上限 (2067)"},"request_id":"req-9f2c"}`

// The line a reader acts on is the host's, not the provider's: the provider
// asked for a retry that cannot fix an exhausted allowance.
func TestQuotaExhaustionLeadsWithTheHostCopy(t *testing.T) {
	got := explainError(&provider.APIError{Provider: "minimax", Status: 402, Body: quotaBody}).Error()
	first, _, _ := strings.Cut(got, "\n")
	if first != i18n.M.ProviderErrQuotaExceeded {
		t.Fatalf("first line = %q, want the host's quota line", first)
	}
	if strings.Contains(first, "Internal server error") {
		t.Errorf("the provider's own sentence led: %q", first)
	}
	for _, want := range []string{"req-9f2c", "insufficient_balance_error", "HTTP status: 402"} {
		if !strings.Contains(got, want) {
			t.Errorf("details = %q, want them to carry %q", got, want)
		}
	}
}

// The same exhausted allowance arrives under whatever status the gateway
// felt like; both statuses misled the reader into waiting.
func TestQuotaExhaustionUnderTheWrongStatus(t *testing.T) {
	got := explainError(&provider.APIError{Provider: "minimax", Status: 500, Body: quotaBody}).Error()
	if !strings.HasPrefix(got, i18n.M.ProviderErrQuotaExceeded) {
		t.Errorf("500 with a quota body = %q, want the host's quota line first", got)
	}
	if strings.Contains(got, i18n.M.ProviderErrServer) {
		t.Errorf("a quota body must not read as an internal fault: %q", got)
	}
}

// A rate limit is a statement about waiting; an exhausted allowance is a
// statement about the account. They must not read as the same thing.
func TestRateLimitKeepsItsOwnCopy(t *testing.T) {
	got := explainError(&provider.APIError{Provider: "minimax", Status: 429, Body: `{"error":{"message":"slow down"}}`}).Error()
	if !strings.HasPrefix(got, i18n.M.ProviderErrRateLimited) {
		t.Errorf("429 = %q, want the rate-limit line", got)
	}
	if strings.HasPrefix(got, i18n.M.ProviderErrQuotaExceeded) {
		t.Errorf("429 must not read as a quota failure: %q", got)
	}
	if i18n.M.ProviderErrRateLimited == i18n.M.ProviderErrQuotaExceeded {
		t.Error("the rate-limit line and the quota line are the same text")
	}
}

// A gateway that reports its failure inside a stream it already answered
// 200 to carries no status at all; the provider's own code is the only
// evidence that the allowance, rather than the wire, ran out.
func TestQuotaInAStreamFailureCarriesTheHostCopy(t *testing.T) {
	payload := &provider.StreamPayloadError{
		Provider: "minimax",
		Message:  "M3.1-Flash: Internal server error. Please retry your request.",
		Code:     "insufficient_balance_error",
	}
	for name, err := range map[string]error{
		"payload":     payload,
		"interrupted": provider.StreamInterrupt(payload, provider.StreamInterruptUpstreamError),
	} {
		got := explainError(err).Error()
		if !strings.HasPrefix(got, i18n.M.ProviderErrQuotaExceeded) {
			t.Errorf("%s: = %q, want the host's quota line first", name, got)
		}
		if !strings.Contains(got, "M3.1-Flash: Internal server error") {
			t.Errorf("%s: the provider's own words were dropped: %q", name, got)
		}
	}
}

// The request id is what the provider's support asks for; losing it to a
// shorter summary makes the failure undiagnosable.
func TestQuotaDetailKeepsTheProviderRequestID(t *testing.T) {
	got := explainError(&provider.APIError{Provider: "minimax", Status: 402, Body: quotaBody}).Error()
	if !strings.Contains(got, "req-9f2c") {
		t.Errorf("details = %q, want the provider's request id", got)
	}
}
