// Package dto is a package for jav tasks
package dto

import (
	"strings"
)

type MovieResponse struct {
	Code         string   `json:"code"`
	ImageURLs    []string `json:"image_urls"`
	Tags         []string `json:"tags"`
	Descriptions []string `json:"descriptions"`
	Actresses    []string `json:"actresses"`
	Downloads    []string `json:"downloads"`
}

// CacheWeight estimates the bytes retained by Clone.
func (m *MovieResponse) CacheWeight() int {
	if m == nil {
		return 0
	}
	weight := 136 + len(m.Code) // one string and five slice headers on a 64-bit build
	for _, list := range [][]string{m.ImageURLs, m.Tags, m.Descriptions, m.Actresses, m.Downloads} {
		weight += len(list) * 16 // one string header per item
		for _, item := range list {
			weight += len(item)
		}
	}
	return weight
}

// Clone copies only the storage that MovieResponse actually references.
func (m *MovieResponse) Clone() *MovieResponse {
	if m == nil {
		return nil
	}
	copyStrings := func(in []string) []string {
		if in == nil {
			return nil
		}
		out := make([]string, len(in))
		for i, item := range in {
			out[i] = strings.Clone(item)
		}
		return out
	}
	return &MovieResponse{
		Code:         strings.Clone(m.Code),
		ImageURLs:    copyStrings(m.ImageURLs),
		Tags:         copyStrings(m.Tags),
		Descriptions: copyStrings(m.Descriptions),
		Actresses:    copyStrings(m.Actresses),
		Downloads:    copyStrings(m.Downloads),
	}
}
