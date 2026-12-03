package config

import (
	"fmt"
	"strings"
)

// renderGrowthCompactRatio writes the fold's early trigger: the share of the
// window at which a fold may run, before the window is full. It is off unless
// the user sets it, so the render says what a reader can change.
func renderGrowthCompactRatio(b *strings.Builder, ratio float64) {
	if ratio > 0 {
		fmt.Fprintf(b, "growth_compact_ratio = %s   # fold may run at this share of the window, before it is full\n", formatFloat(ratio))
		return
	}
	b.WriteString("# growth_compact_ratio = 0.50   # fold may run at this share of the window, before it is full\n")
}
