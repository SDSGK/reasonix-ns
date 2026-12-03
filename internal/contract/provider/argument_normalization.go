package provider

const (
	// ArgumentEnvelopeUnwrapped marks a redundant {"arguments": {...}} wrapper
	// the host removed before execution.
	ArgumentEnvelopeUnwrapped = "redundant_arguments_envelope"
	// ArgumentArrayCoerced marks an object the host read as the array its
	// schema declares.
	ArgumentArrayCoerced = "array_argument_coerced"
)

// ArgumentNormalization is host-only evidence of a rewrite the host made to
// the arguments before execution: a redundant envelope removed, or an object
// read as the list its schema declares. Arguments remains the original
// provider output, including signed payloads.
type ArgumentNormalization struct {
	Reason    string `json:"reason"`
	Original  string `json:"original"`
	Effective string `json:"effective"`
}

// ExecutionArguments reads the host's effective input without rewriting history.
func (c ToolCall) ExecutionArguments() string {
	if c.ArgumentNormalization == nil || c.ArgumentNormalization.Original != c.Arguments {
		return c.Arguments
	}
	switch c.ArgumentNormalization.Reason {
	case ArgumentEnvelopeUnwrapped, ArgumentArrayCoerced:
		return c.ArgumentNormalization.Effective
	}
	return c.Arguments
}

func hasArgumentNormalization(calls []ToolCall) bool {
	for _, call := range calls {
		if call.ArgumentNormalization != nil {
			return true
		}
	}
	return false
}

func withoutArgumentNormalization(calls []ToolCall) []ToolCall {
	if !hasArgumentNormalization(calls) {
		return calls
	}
	out := append([]ToolCall(nil), calls...)
	for i := range out {
		out[i].ArgumentNormalization = nil
	}
	return out
}
