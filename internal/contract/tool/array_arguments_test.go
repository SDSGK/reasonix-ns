package tool

import (
	"encoding/json"
	"reflect"
	"testing"
)

const tasksSchema = `{"type":"object","properties":{"tasks":{"type":"array","minItems":1,"maxItems":8,"items":` +
	`{"type":"object","properties":{"title":{"type":"string"},"task":{"type":"string"}},` +
	`"required":["title","task"]}}},"required":["tasks"]}`

// assertJSONEqual compares what the two documents say. Their bytes differ when
// the same object is written in a different field order, which says nothing.
func assertJSONEqual(t *testing.T, got, want string) {
	t.Helper()
	var left, right any
	if err := json.Unmarshal([]byte(got), &left); err != nil {
		t.Fatalf("got is not JSON: %v", err)
	}
	if err := json.Unmarshal([]byte(want), &right); err != nil {
		t.Fatalf("want is not JSON: %v", err)
	}
	if !reflect.DeepEqual(left, right) {
		t.Fatalf("got %s, want %s", got, want)
	}
}

// A model that names its work writes a map where the schema wants a list. The
// values carry the same work, so the host reads them as the list.
func TestNamedEntriesBecomeTheArrayTheSchemaDeclares(t *testing.T) {
	got, changed := NormalizeArrayArguments(json.RawMessage(tasksSchema),
		json.RawMessage(`{"tasks":{"b":{"title":"B","task":"second"},"a":{"title":"A","task":"first"}}}`))
	if !changed {
		t.Fatal("named entries were not read as the array the schema declares")
	}
	const want = `{"tasks":[{"title":"A","task":"first"},{"title":"B","task":"second"}]}`
	assertJSONEqual(t, string(got), want)
}

// Numbered names read as a sequence, so they sort as numbers rather than as
// text: "10" comes after "2".
func TestNumberedNamesSortAsNumbers(t *testing.T) {
	got, changed := NormalizeArrayArguments(json.RawMessage(tasksSchema),
		json.RawMessage(`{"tasks":{"10":{"title":"T","task":"tenth"},"2":{"title":"T","task":"second"}}}`))
	if !changed {
		t.Fatal("numbered entries were not read as the array the schema declares")
	}
	const want = `{"tasks":[{"title":"T","task":"second"},{"title":"T","task":"tenth"}]}`
	assertJSONEqual(t, string(got), want)
}

// Only a shape the schema admits is converted. Everything else stays as the
// caller wrote it, so a call that is wrong for another reason is still
// refused for that reason.
func TestOnlyAnAdmittedShapeIsConverted(t *testing.T) {
	for name, args := range map[string]string{
		"a value that is not an item":                         `{"tasks":{"a":"nope"}}`,
		"an item missing a required field":                    `{"tasks":{"a":{"title":"A"}}}`,
		"an item carrying a field the schema does not define": `{"tasks":{"a":{"title":"A","task":"T","extra":1}}}`,
		"a list already":                                      `{"tasks":[{"title":"A","task":"T"}]}`,
		"a field the schema does not declare as a list":       `{"path":"a"}`,
	} {
		t.Run(name, func(t *testing.T) {
			got, changed := NormalizeArrayArguments(json.RawMessage(tasksSchema), json.RawMessage(args))
			if changed {
				t.Fatalf("arguments were reshaped into %s", got)
			}
			if string(got) != args {
				t.Fatalf("arguments changed to %s", got)
			}
		})
	}
}

// An empty map says nothing about what the list holds, so it is left alone
// rather than turned into an empty list the schema refuses.
func TestAnEmptyMapIsLeftAlone(t *testing.T) {
	args := `{"tasks":{}}`
	got, changed := NormalizeArrayArguments(json.RawMessage(tasksSchema), json.RawMessage(args))
	if changed || string(got) != args {
		t.Fatalf("an empty map was reshaped into %s", got)
	}
}
