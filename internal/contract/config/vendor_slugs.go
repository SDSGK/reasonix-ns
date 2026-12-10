package config

import (
	_ "embed"
	"encoding/json"
	"slices"
)

//go:embed vendor_slugs.json
var vendorSlugsJSON []byte

// vendorSlugsDoc is what the file carries.
type vendorSlugsDoc struct {
	Vendors []string `json:"vendors"`
}

// VendorSlugs lists every vendor a curated preset names, in the order the
// presets declare them. The window draws its marks from this list: a vendor
// the kernel serves but the window has no mark for shows its name, and a mark
// for a vendor the kernel does not serve is never drawn.
func VendorSlugs() []string {
	var doc vendorSlugsDoc
	if err := json.Unmarshal(vendorSlugsJSON, &doc); err != nil {
		return nil
	}
	return doc.Vendors
}

// DeclaredVendorSlugs lists the vendors the curated presets name, in the order
// the presets declare them. The file above carries the same list for the
// window to read; a test holds the two to each other.
func DeclaredVendorSlugs() []string {
	var out []string
	for _, preset := range curatedProviderPresets {
		if preset.Vendor == "" || slices.Contains(out, preset.Vendor) {
			continue
		}
		out = append(out, preset.Vendor)
	}
	return out
}
