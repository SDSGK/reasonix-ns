// A failure the far side reported inside a stream it had already answered 200
// to. The connection layer never sees it: the headers succeeded, so only the
// body carried the failure.
package provider

import "errors"

// UpstreamFailure reports whether err is an upstream failure the far side
// reported inside an established stream, and the retry cause and status it
// carries. The answer comes from the identity the producer typed, never from
// the wording. A stream interruption is not one of these: the wire broke there.
func UpstreamFailure(err error) (cause RetryCause, status int, ok bool) {
	if err == nil || IsStreamInterrupted(err) {
		return "", 0, false
	}
	var payload *StreamPayloadError
	if errors.As(err, &payload) {
		return RetryCauseUpstreamError, 0, true
	}
	var api *APIError
	if errors.As(err, &api) && RetryableStatus(api.Status) {
		return RetryCauseUpstreamStatus, api.Status, true
	}
	return "", 0, false
}
