package tool

import (
	"encoding/json"
	"slices"
	"sort"
	"strconv"
)

// NormalizeArrayArguments reads an object where the schema declares an
// array as that array, when every value in it is an item the schema
// admits. A model that names its work writes {"a": {...}, "b": {...}}
// where the schema wants [{"title": ..., "task": ...}]: the values carry
// the same work and the keys are the names.
func NormalizeArrayArguments(schema, args json.RawMessage) (json.RawMessage, bool) {
	var declared struct {
		Properties map[string]json.RawMessage `json:"properties"`
	}
	if json.Unmarshal(schema, &declared) != nil || len(declared.Properties) == 0 {
		return args, false
	}
	value, err := uniqueJSON(args)
	if err != nil {
		return args, false
	}
	got, ok := value.(map[string]any)
	if !ok {
		return args, false
	}
	changed := false
	for name, property := range declared.Properties {
		raw, supplied := got[name]
		if !supplied || !declaresArray(property) {
			continue
		}
		entries, ok := raw.(map[string]any)
		if !ok || len(entries) == 0 {
			continue
		}
		items, ok := arrayItemSchema(property)
		if !ok {
			continue
		}
		converted, ok := entriesAsArray(entries, items)
		if !ok {
			continue
		}
		// The conversion must not produce a list the schema refuses: the
		// bounds are the schema's own, so a list past them is a call the
		// caller got wrong and is left alone to be refused for that reason.
		if !items.admits(len(converted)) {
			continue
		}
		got[name] = converted
		changed = true
	}
	if !changed {
		return args, false
	}
	out, err := json.Marshal(got)
	if err != nil {
		return args, false
	}
	return out, true
}

// declaresArray reports whether the property declares an array.
func declaresArray(property json.RawMessage) bool {
	var one struct {
		Type json.RawMessage `json:"type"`
	}
	if json.Unmarshal(property, &one) != nil {
		return false
	}
	var single string
	if json.Unmarshal(one.Type, &single) == nil {
		return single == "array"
	}
	var several []string
	if json.Unmarshal(one.Type, &several) == nil {
		return slices.Contains(several, "array")
	}
	return false
}

// arrayItemSchema reads the item schema of an array property.
func arrayItemSchema(property json.RawMessage) (itemSchema, bool) {
	var wrapper struct {
		Items    json.RawMessage `json:"items"`
		MinItems *int            `json:"minItems"`
		MaxItems *int            `json:"maxItems"`
	}
	if json.Unmarshal(property, &wrapper) != nil || len(wrapper.Items) == 0 {
		return itemSchema{}, false
	}
	var items struct {
		Type       string                     `json:"type"`
		Properties map[string]json.RawMessage `json:"properties"`
		Required   []string                   `json:"required"`
	}
	if json.Unmarshal(wrapper.Items, &items) != nil {
		return itemSchema{}, false
	}
	// Only a list of objects can be read out of a named map: a list of
	// strings has no named fields to read, so a conversion would be inventing
	// a shape the schema never described.
	if items.Type != "" && items.Type != "object" {
		return itemSchema{}, false
	}
	if len(items.Properties) == 0 {
		return itemSchema{}, false
	}
	return itemSchema{
		Properties: items.Properties,
		Required:   items.Required,
		MinItems:   wrapper.MinItems,
		MaxItems:   wrapper.MaxItems,
	}, true
}

// itemSchema is what an array's elements must look like.
type itemSchema struct {
	Properties map[string]json.RawMessage
	Required   []string
	MinItems   *int
	MaxItems   *int
}

// admits reports whether a list of n items is one the schema allows. A bound
// the schema does not state is not a limit.
func (s itemSchema) admits(n int) bool {
	if s.MinItems != nil && n < *s.MinItems {
		return false
	}
	if s.MaxItems != nil && n > *s.MaxItems {
		return false
	}
	return true
}

// entriesAsArray turns a named map into the array of items it describes, in a
// stable order. It refuses anything the item schema does not admit: a value
// that is not an object, one that misses a required field, or one that carries
// a field the schema does not define.
func entriesAsArray(entries map[string]any, items itemSchema) ([]any, bool) {
	keys := make([]string, 0, len(entries))
	for key := range entries {
		keys = append(keys, key)
	}
	sortEntryKeys(keys)
	out := make([]any, 0, len(keys))
	for _, key := range keys {
		entry, ok := entries[key].(map[string]any)
		if !ok {
			return nil, false
		}
		for _, required := range items.Required {
			if _, present := entry[required]; !present {
				return nil, false
			}
		}
		for name := range entry {
			if _, declared := items.Properties[name]; !declared {
				return nil, false
			}
		}
		out = append(out, entry)
	}
	return out, true
}

// sortEntryKeys orders the names of the entries. Numbered names read as a
// sequence, so they sort as numbers; anything else sorts as text.
func sortEntryKeys(keys []string) {
	numbers := make([]int, len(keys))
	for i, key := range keys {
		n, err := strconv.Atoi(key)
		if err != nil {
			sort.Strings(keys)
			return
		}
		numbers[i] = n
	}
	order := make([]int, len(keys))
	for i := range order {
		order[i] = i
	}
	sort.SliceStable(order, func(a, b int) bool {
		if numbers[order[a]] != numbers[order[b]] {
			return numbers[order[a]] < numbers[order[b]]
		}
		return keys[order[a]] < keys[order[b]]
	})
	sorted := make([]string, len(keys))
	for i, j := range order {
		sorted[i] = keys[j]
	}
	copy(keys, sorted)
}
