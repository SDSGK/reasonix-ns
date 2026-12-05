package control

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"reasonix/internal/base/i18n"
	"reasonix/internal/base/neterr"
	"reasonix/internal/base/secrets"
	"reasonix/internal/contract/provider"
)

// explainError maps a provider HTTP failure to an actionable, localized message
// so the turn-done error the UI shows is never a bare status code or silent
// failure. Unknown errors (and nil) pass through unchanged.
func explainError(err error) error {
	if err == nil {
		return nil
	}
	var recoveryErr *provider.ContinuationRecoveryError
	if errors.As(err, &recoveryErr) {
		return &provider.ContinuationRecoveryError{Err: explainError(recoveryErr.Err)}
	}
	if msg := providerQuotaMessage(err); msg != "" {
		if reason := quotaReason(err); reason != "" {
			return fmt.Errorf("%s\n%s", msg, reason)
		}
		return errors.New(msg)
	}
	if provider.IsStreamInterrupted(err) {
		return fmt.Errorf("model stream interrupted after recovery attempts: %s. The partial response was kept; retry or ask Reasonix to continue", err.Error())
	}
	var dnsErr *net.DNSError
	if errors.As(err, &dnsErr) {
		msg := i18n.M.ProviderErrDNSTemporary
		if dnsErr.IsNotFound {
			msg = i18n.M.ProviderErrDNSNotFound
		}
		return fmt.Errorf(msg, dnsErr.Name)
	}
	if neterr.IsConnReset(err) {
		return fmt.Errorf("model stream disconnected before completion after retry attempts: %s. Check the provider/proxy connection, then retry or ask Reasonix to continue", err.Error())
	}
	var apiErr *provider.APIError
	if errors.As(err, &apiErr) {
		if msg := providerContentSafetyMessage(apiErr); msg != "" {
			if reason := apiErrorReason(apiErr); reason != "" {
				return fmt.Errorf("%s\n%s", msg, reason)
			}
			return errors.New(msg)
		}
		msg := i18n.M.ProviderStatusMessage(apiErr.Status)
		if msg == "" {
			return err
		}
		if reason := apiErrorReason(apiErr); reason != "" {
			return fmt.Errorf("%s\n%s", msg, reason)
		}
		return errors.New(msg)
	}
	var authErr *provider.AuthError
	if errors.As(err, &authErr) {
		msg := i18n.M.ProviderErrAuth
		if authErr.HasKey {
			msg = i18n.M.ProviderErrAuthRejected
		}
		switch {
		case authErr.KeyEnv != "" && authErr.KeySource != "":
			msg = fmt.Sprintf("%s (%s from %s)", msg, authErr.KeyEnv, authErr.KeySource)
		case authErr.KeyEnv != "":
			msg = fmt.Sprintf("%s (%s)", msg, authErr.KeyEnv)
		}
		// Relays explain *why* auth failed in the body ("token expired", key
		// not entitled to the model) — as diagnostic here as on APIError, but
		// auth bodies also echo credentials, so scrub key material first.
		if reason := redactAuthReason(providerBodyReason(authErr.Body)); reason != "" {
			return fmt.Errorf("%s\n%s", msg, reason)
		}
		return errors.New(msg)
	}
	return err
}

// providerQuotaMessage recognizes a refusal that names an exhausted
// allowance before the status mapping calls it a balance problem. The
// provider's own words are the evidence: a spent plan allowance and a
// concurrency guard can produce the same refusal, so the host offers both
// ways forward instead of asserting the balance is empty.
func providerQuotaMessage(err error) string {
	var apiErr *provider.APIError
	if errors.As(err, &apiErr) {
		if apiErr.Status == http.StatusPaymentRequired || quotaRefusal(apiErr.Body) {
			return i18n.M.ProviderErrQuotaExceeded
		}
	}
	var payload *provider.StreamPayloadError
	if errors.As(err, &payload) {
		if namesExhaustedAllowance(payload.Message, payload.Code, payload.Type) {
			return i18n.M.ProviderErrQuotaExceeded
		}
	}
	return ""
}

// quotaReason keeps what the provider sent about the refusal: its raw body,
// the request id support looks the call up by, and the trace the host kept.
func quotaReason(err error) string {
	var apiErr *provider.APIError
	if errors.As(err, &apiErr) {
		status := "HTTP status: " + strconv.Itoa(apiErr.Status)
		return apiErrorDetail(apiErr, status+"\n"+strings.TrimSpace(clampRunes(apiErr.Body, 800)))
	}
	var payload *provider.StreamPayloadError
	if errors.As(err, &payload) {
		details := make([]string, 0, 2)
		if message := strings.TrimSpace(clampRunes(payload.Message, 800)); message != "" {
			details = append(details, message)
		}
		if code := strings.TrimSpace(cmp.Or(payload.Code, payload.Type)); code != "" {
			details = append(details, "Provider code: "+clampRunes(code, 200))
		}
		return strings.Join(details, "\n")
	}
	return ""
}

// quotaMarkers are the words a provider uses when the refusal is about the
// allowance rather than about the request. They are the provider's own
// vocabulary, read from its error envelope — never from anything a person
// typed.
var quotaMarkers = []string{"insufficient_balance", "quota_exhausted", "insufficient_quota", "余额不足", "用量上限"}

// quotaRefusal reports whether the provider's own account of a refusal names
// an exhausted allowance: the identity fields of its envelope first, its raw
// body second for a provider that writes only prose.
func quotaRefusal(body string) bool {
	codes := providerRefusalCodes(body)
	if len(codes) > 0 && namesExhaustedAllowance(codes...) {
		return true
	}
	return namesExhaustedAllowance(body)
}

// namesExhaustedAllowance reports whether the provider's own words name an
// exhausted allowance.
func namesExhaustedAllowance(fields ...string) bool {
	for _, field := range fields {
		lower := strings.ToLower(field)
		for _, marker := range quotaMarkers {
			if strings.Contains(lower, marker) {
				return true
			}
		}
	}
	return false
}

// providerRefusalCodes reads the identity fields a provider stamps on its
// refusal: the code and type of the error, and the status it reports beside
// them. A body that names an exhausted allowance says so in one of them.
func providerRefusalCodes(body string) []string {
	var envelope struct {
		Code    string `json:"code"`
		Type    string `json:"type"`
		Message string `json:"message"`
		Error   struct {
			Code    string `json:"code"`
			Type    string `json:"type"`
			Message string `json:"message"`
		} `json:"error"`
		BaseResp struct {
			StatusMsg string `json:"status_msg"`
		} `json:"base_resp"`
	}
	if json.Unmarshal([]byte(body), &envelope) != nil {
		return nil
	}
	codes := []string{envelope.Error.Type, envelope.Error.Code, envelope.Type, envelope.Code}
	return append(codes, envelope.BaseResp.StatusMsg, envelope.Error.Message, envelope.Message)
}

// apiErrorReason returns the provider's verbatim reason for a failed request —
// the localized line names the category, the body names the actual cause
// (context-length exceeded, unpaired tool_calls, a relay's "no available
// channel"). Every mapped status surfaces its body, not just the
// request-shaped 4xx: relay gateways wrap the real failure — dead upstream
// channel, unsupported tools, exhausted quota — in a 402/429/5xx body, and
// without it those errors are undiagnosable from the category line alone.
func apiErrorReason(e *provider.APIError) string {
	return apiErrorDetail(e, providerBodyReason(e.Body))
}

// apiErrorDetail assembles the lines under the host's category line: what
// the provider said, the request id it stamped on the call, the trace id,
// and what the host knows about the request.
func apiErrorDetail(e *provider.APIError, reason string) string {
	details := make([]string, 0, 4)
	if reason != "" {
		details = append(details, reason)
	}
	if id := providerRequestID(e.Body); id != "" {
		details = append(details, "Request ID: "+clampRunes(id, 200))
	}
	if traceID := strings.TrimSpace(e.TraceID); traceID != "" {
		details = append(details, "Trace ID: "+clampRunes(traceID, 200))
	}
	if e.ToolContext != "" {
		details = append(details, e.ToolContext)
	}
	return strings.Join(details, "\n")
}

// providerRequestID reads the id a provider stamps on the call it refused;
// support looks the call up by it.
func providerRequestID(body string) string {
	if body == "" {
		return ""
	}
	var parsed struct {
		RequestID string `json:"request_id"`
		Error     struct {
			RequestID string `json:"request_id"`
		} `json:"error"`
		BaseResp struct {
			RequestID string `json:"request_id"`
		} `json:"base_resp"`
	}
	if json.Unmarshal([]byte(body), &parsed) != nil {
		return ""
	}
	for _, id := range []string{parsed.RequestID, parsed.Error.RequestID, parsed.BaseResp.RequestID} {
		if id = strings.TrimSpace(id); id != "" {
			return id
		}
	}
	return ""
}

var (
	miniMax1026CodeRe = regexp.MustCompile(`(^|[^0-9])1026([^0-9]|$)`)
	miniMax1027CodeRe = regexp.MustCompile(`(^|[^0-9])1027([^0-9]|$)`)
)

// providerContentSafetyMessage recognizes MiniMax's provider-specific content
// review failures before the generic HTTP 422 mapping calls them invalid
// parameters. A custom-named MiniMax provider is still recognized by the
// documented status text; numeric-only errors require a MiniMax provider name
// so another OpenAI-compatible API cannot accidentally inherit this meaning.
func providerContentSafetyMessage(e *provider.APIError) string {
	if e == nil || e.Status != 422 {
		return ""
	}
	body := strings.ToLower(e.Body)
	providerName := strings.ToLower(e.Provider)
	isMiniMax := strings.Contains(providerName, "minimax")
	switch {
	case strings.Contains(body, "input new_sensitive") || isMiniMax && miniMax1026CodeRe.MatchString(body):
		return i18n.M.ProviderErrInputSensitive
	case strings.Contains(body, "output new_sensitive") || isMiniMax && miniMax1027CodeRe.MatchString(body):
		return i18n.M.ProviderErrOutputSensitive
	default:
		return ""
	}
}

// redactAuthReason scrubs key material from an auth-failure reason before
// display. Deliberately applied only to 401/403 bodies: other statuses don't
// carry credentials, and 400 schema errors legitimately contain long
// identifiers that this stronger scrub would mangle.
func redactAuthReason(s string) string {
	return secrets.RedactCredentials(s)
}

// providerBodyReason pulls the human reason from an OpenAI/Anthropic-shaped
// error body ({"error":{"message":…}}) or MiniMax's base_resp envelope,
// falling back to the trimmed raw body.
func providerBodyReason(body string) string {
	if body == "" {
		return ""
	}
	var parsed struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
		BaseResp struct {
			StatusMsg string `json:"status_msg"`
		} `json:"base_resp"`
	}
	if json.Unmarshal([]byte(body), &parsed) == nil {
		switch {
		case parsed.Error.Message != "":
			return clampRunes(parsed.Error.Message, 800)
		case parsed.BaseResp.StatusMsg != "":
			return clampRunes(parsed.BaseResp.StatusMsg, 800)
		}
	}
	return clampRunes(body, 800)
}

func clampRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max]) + "…"
}
