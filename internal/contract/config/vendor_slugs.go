package config

import (
	_ "embed"
)

//go:embed vendor_slugs.json
var vendorSlugsJSON []byte

// vendorSlugsDoc is what the file carries.
type vendorSlugsDoc struct {
	Vendors []string `json:"vendors"`
}
