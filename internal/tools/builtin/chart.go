package builtin

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"

	"reasonix/internal/contract/chartspec"
	"reasonix/internal/contract/tool"
)

func init() { tool.RegisterBuiltin(renderChart{}) }

// ChartToolName is the name a frontend recognises a chart call by.
const ChartToolName = chartspec.ToolName

// renderChart validates a chart spec and answers with its identity and a text
// summary. The spec itself rides in the call's arguments, which the session
// already stores; nothing here draws, fetches or writes.
type renderChart struct{}

func (renderChart) Name() string { return ChartToolName }

func (renderChart) Description() string {
	return "Show the user a chart inline. spec_version is 1. A mark's type is bar, line or pie; stacked and donut are flags on it, and a pie mark ignores them. Columns are typed number, string or date, and rows hold only those values — no URLs, markup or colours. Returns a chart_id and a text summary, not the rows."
}

func (renderChart) ReadOnly() bool { return true }

func (renderChart) Schema() json.RawMessage {
	return json.RawMessage(`{"type":"object","additionalProperties":false,"required":["spec_version","title","data","marks"],"properties":{` +
		`"spec_version":{"type":"integer","minimum":1,"maximum":1,"description":"The spec version; 1 is the only one that exists."},` +
		`"title":{"type":"string","description":"The chart's title."},` +
		`"data":{"type":"object","required":["columns","rows"],"description":"The values to draw.","properties":{"columns":{"type":"array","description":"What each column holds.","items":{"type":"object","required":["name","type"],"properties":{"name":{"type":"string","description":"The column's name, as a mark's x and y refer to it."},"type":{"type":"string","enum":["number","string","date"],"description":"How the column's values are read."}}}},"rows":{"type":"array","description":"The rows of values, each in column order.","items":{"type":"array"}}}},` +
		`"marks":{"type":"array","description":"What to draw from the data.","items":{"type":"object","required":["type","x","y"],"properties":{"type":{"type":"string","enum":["bar","line","pie"],"description":"The shape to draw."},"x":{"type":"string","description":"The column on the x axis."},"y":{"type":"array","items":{"type":"string"},"description":"The numeric columns to plot against x."},"color":{"type":"string","description":"A string column that splits each y into one series per value; a pie takes none."},"stacked":{"type":"boolean","description":"Stack this series on the one before it; a bar only."},"donut":{"type":"boolean","description":"Cut the hole in a pie; a pie only."}}}},` +
		`"x_axis":{"type":"object","description":"The x axis: title, unit, scale (linear or log) and format (integer, decimal or percent)."},` +
		`"y_axis":{"type":"object","description":"The y axis: title, unit, scale (linear or log) and format (integer, decimal or percent)."}}}`)
}

// Execute refuses with a *chartspec.Error, whose code is the identity a caller
// branches on; the spec is never echoed back.
func (renderChart) Execute(_ context.Context, args json.RawMessage) (string, error) {
	spec, err := chartspec.Parse(args)
	if err != nil {
		return "", err
	}
	return "chart_id: " + ChartID(spec) + "\n" + spec.Summary(), nil
}

// ChartID names a spec by its canonical bytes, so the same chart has one id
// wherever it is rebuilt from.
func ChartID(spec *chartspec.Spec) string {
	b, err := spec.Canonical()
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(b)
	return "chart-" + hex.EncodeToString(sum[:6])
}
