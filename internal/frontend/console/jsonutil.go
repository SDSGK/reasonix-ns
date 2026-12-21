package console

import (
	"encoding/json"
	"errors"
	"os"
	"time"
)

// readFileIfExists returns nil (nil, nil) when path does not exist, so callers
// can distinguish "no config yet" from a corrupt file.
func readFileIfExists(path string) ([]byte, error) {
	body, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	return body, nil
}

// marshalIndent renders config with a trailing newline so hand inspection and
// diffs stay stable.
func marshalIndent(v any) ([]byte, error) {
	body, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return nil, err
	}
	return append(body, '\n'), nil
}

// readJSONIfExists decodes a config file when present, leaving dst untouched
// when the file is absent. A malformed file is an error: silently replacing it
// would discard the user's run configuration.
func readJSONIfExists(path string, dst any) error {
	body, err := readFileIfExists(path)
	if err != nil {
		return err
	}
	if body == nil {
		return nil
	}
	if err := json.Unmarshal(body, dst); err != nil {
		return &ConfigError{Path: path, Err: err}
	}
	return nil
}

// ConfigError marks a corrupt configuration file with its location so callers
// can tell "bad file" from "no file".
type ConfigError struct {
	Path string
	Err  error
}

func (e *ConfigError) Error() string { return "console config: " + e.Path + ": " + e.Err.Error() }
func (e *ConfigError) Unwrap() error { return e.Err }

func nowRFC3339() string { return time.Now().UTC().Format(time.RFC3339) }
