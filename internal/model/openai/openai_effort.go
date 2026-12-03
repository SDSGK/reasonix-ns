package openai

import (
	"fmt"

	"reasonix/internal/contract/provider"
)

// effortContext is what a protocol's own rules decide from: the endpoint that
// is being talked to, what it declares it accepts, and what the request asked
// for. The rules themselves live in resolve, so the constructor reads as the
// list of what it knows rather than as the list of what it checks.
type effortContext struct {
	cfg                provider.Config
	name               string
	protocol           string
	deepseek           bool
	deepseekV4Flash    bool
	minimax            bool
	zhipu              bool
	zhipuDepth         string
	longcat            bool
	ollamaCloud        bool
	hasExplicitEfforts bool
	supportedEfforts   []string
}

// resolve applies the protocol's rules to the requested depth. It answers the
// depth to ask for and the thinking knob to send, or the reason the request
// cannot be built.
//
// The order of the cases is the order the rules are consulted in.
func (e effortContext) resolve(effort, thinkingType string) (string, string, error) {
	switch {
	case e.protocol == "none":
		return "", thinkingType, nil
	case e.deepseek:
		if thinkingType == "disabled" {
			return "", thinkingType, nil
		}
		switch effort {
		case "", "off": // "off" is a retired level (disabled thinking); fall back to the default depth
			return "high", thinkingType, nil
		case "disabled":
			if e.hasExplicitEfforts && !supportsEffort(e.supportedEfforts, effort) {
				return "", "", fmt.Errorf("openai: provider %q: effort %q is not listed in supported_efforts: %v: %w", e.name, effort, e.supportedEfforts, provider.ErrEffortRefused)
			}
			// DeepSeek can turn thinking off too; route through thinking.type and
			// drop the depth hint so the wire carries thinking.type=disabled only.
			return "", "disabled", nil
		default:
			if e.hasExplicitEfforts {
				// A provider that declares supported_efforts defines the endpoint's
				// complete effort vocabulary. Honor that list for compatible DeepSeek
				// request shapes instead of applying the built-in official scale.
				if !supportsEffort(e.supportedEfforts, effort) {
					return "", "", fmt.Errorf("openai: provider %q: effort %q is not listed in supported_efforts: %v: %w", e.name, effort, e.supportedEfforts, provider.ErrEffortRefused)
				}
				return effort, thinkingType, nil
			}
			switch effort {
			case "low":
				if !e.deepseekV4Flash {
					return "", "", fmt.Errorf("openai: provider %q uses DeepSeek thinking; effort low requires deepseek-v4-flash or explicit supported_efforts", e.name)
				}
			case "high", "max":
			default:
				return "", "", fmt.Errorf("openai: provider %q uses DeepSeek thinking; effort must be low, high, max, or disabled", e.name)
			}
			return effort, thinkingType, nil
		}
	case e.minimax:
		resolved, err := resolveMiniMaxEffort(e.cfg, effort)
		if err != nil {
			return "", "", err
		}
		return resolved, thinkingType, nil
	case e.zhipu:
		resolved, err := resolveZhipuEffort(e.name, e.zhipuDepth, effort)
		if err != nil {
			return "", "", err
		}
		return resolved, thinkingType, nil
	case e.longcat:
		// LongCat exposes a binary thinking knob on its OpenAI-compatible endpoint:
		// thinking.type=enabled|disabled. It documents reasoning text via
		// reasoning_content, but not the generic reasoning_effort scale.
		switch effort {
		case "", "enabled", "disabled":
		default:
			return "", "", fmt.Errorf("openai: provider %q uses LongCat thinking; effort must be enabled or disabled", e.name)
		}
		return effort, thinkingType, nil
	case e.ollamaCloud:
		// Hosted Ollama Cloud uses top-level reasoning_effort. "none" and the
		// legacy/off aliases omit the field, which lets the model run without
		// thinking; local Ollama is not auto-detected.
		switch effort {
		case "", "none", "disabled", "off":
			return "", thinkingType, nil
		case "xhigh", "max":
			return "max", thinkingType, nil
		case "low", "medium", "high":
		default:
			return "", "", fmt.Errorf("openai: provider %q uses Ollama Cloud thinking; effort must be none, low, medium, high, or max", e.name)
		}
		return effort, thinkingType, nil
	case effort != "":
		if e.hasExplicitEfforts {
			// Explicit endpoint metadata overrides the generic OpenAI enum and its
			// legacy max-to-high compatibility clamp.
			if !supportsEffort(e.supportedEfforts, effort) {
				return "", "", fmt.Errorf("openai: provider %q: effort %q is not listed in supported_efforts: %v: %w", e.name, effort, e.supportedEfforts, provider.ErrEffortRefused)
			}
			return effort, thinkingType, nil
		}
		// Non-DeepSeek backends use OpenAI's reasoning_effort scale (low/medium/
		// high) by default. Without an explicit provider vocabulary, max remains
		// clamped to the OpenAI ceiling because MiMo and similar backends reject it.
		switch effort {
		case "max":
			return "high", thinkingType, nil
		case "low", "medium", "high":
		default:
			return "", "", fmt.Errorf("openai: provider %q: effort must be low, medium, or high: %w", e.name, provider.ErrEffortRefused)
		}
		return effort, thinkingType, nil
	}
	return effort, thinkingType, nil
}
