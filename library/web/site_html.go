package web

import (
	"fmt"
	"html"
	"regexp"
	"strings"
)

type metaTagSelector struct {
	attrKey   string
	attrValue string
}

var (
	reTitle         = regexp.MustCompile(`(?i)<title>.*?</title>`)
	reFavicon       = regexp.MustCompile(`(?i)<link[^>]*?rel="icon"[^>]*?>`)
	reHref          = regexp.MustCompile(`(?i)href="[^"]*"`)
	reHeadClose     = regexp.MustCompile(`(?i)</head>`)
	reRootContainer = regexp.MustCompile(`(?i)<div\s+id="root"\s*></div>`)
	reMetaContent   = regexp.MustCompile(`(?i)content="[^"]*"`)

	// Production SPA metadata uses these fixed selectors on every HTML request.
	// Compile them once instead of rebuilding seven RE2 programs per response.
	reMetaTags = map[metaTagSelector]*regexp.Regexp{
		{attrKey: "name", attrValue: "ramjet-request-trace"}: compileMetaTagRegexp("name", "ramjet-request-trace"),
		{attrKey: "name", attrValue: "ramjet-site"}:          compileMetaTagRegexp("name", "ramjet-site"),
		{attrKey: "name", attrValue: "ramjet-theme"}:         compileMetaTagRegexp("name", "ramjet-theme"),
		{attrKey: "name", attrValue: "description"}:          compileMetaTagRegexp("name", "description"),
		{attrKey: "name", attrValue: "theme-color"}:          compileMetaTagRegexp("name", "theme-color"),
		{attrKey: "property", attrValue: "og:title"}:         compileMetaTagRegexp("property", "og:title"),
		{attrKey: "property", attrValue: "og:description"}:   compileMetaTagRegexp("property", "og:description"),
		{attrKey: "property", attrValue: "og:image"}:         compileMetaTagRegexp("property", "og:image"),
	}
)

// applySiteMetadataToHTML injects meta into htmlDoc and returns the updated HTML string.
func applySiteMetadataToHTML(htmlDoc string, meta SiteMetadata) string {
	htmlDoc = replaceOrInsertTitle(htmlDoc, meta.Title)
	htmlDoc = replaceOrInsertFavicon(htmlDoc, meta.Favicon)

	htmlDoc = upsertMetaTag(htmlDoc, "name", "ramjet-site", meta.ID)
	htmlDoc = upsertMetaTag(htmlDoc, "name", "ramjet-theme", meta.Theme)

	htmlDoc = upsertMetaTag(htmlDoc, "name", "description", meta.Description)
	htmlDoc = upsertMetaTag(htmlDoc, "name", "theme-color", meta.ThemeColor)

	ogTitle := meta.OGTitle
	if ogTitle == "" {
		ogTitle = meta.Title
	}
	ogDescription := meta.OGDescription
	if ogDescription == "" {
		ogDescription = meta.Description
	}

	htmlDoc = upsertMetaTag(htmlDoc, "property", "og:title", ogTitle)
	htmlDoc = upsertMetaTag(htmlDoc, "property", "og:description", ogDescription)
	htmlDoc = upsertMetaTag(htmlDoc, "property", "og:image", meta.OGImage)
	htmlDoc = insertHeadHTML(htmlDoc, meta.HeadHTML)
	htmlDoc = replaceRootFallback(htmlDoc, meta.RootFallbackHTML)

	return htmlDoc
}

// replaceOrInsertTitle updates htmlDoc with the provided title and returns the updated HTML string.
func replaceOrInsertTitle(htmlDoc string, title string) string {
	if strings.TrimSpace(title) == "" {
		return htmlDoc
	}
	escaped := html.EscapeString(title)

	if reTitle.MatchString(htmlDoc) {
		return reTitle.ReplaceAllString(htmlDoc, "<title>"+escaped+"</title>")
	}

	return insertIntoHead(htmlDoc, "<title>"+escaped+"</title>")
}

// replaceOrInsertFavicon updates htmlDoc with the provided favicon and returns the updated HTML string.
func replaceOrInsertFavicon(htmlDoc string, favicon string) string {
	if strings.TrimSpace(favicon) == "" {
		return htmlDoc
	}
	escaped := html.EscapeString(favicon)
	if favicon == landingFavicon {
		// The shared index has a legacy icon MIME type. Only the local landing
		// PNG gets this canonical metadata; other sites remain byte-compatible.
		snippet := `<link rel="icon" type="image/png" href="/landing-icon.png">`
		if reFavicon.MatchString(htmlDoc) {
			return reFavicon.ReplaceAllString(htmlDoc, snippet)
		}
		return insertIntoHead(htmlDoc, snippet)
	}

	if reFavicon.MatchString(htmlDoc) {
		return reFavicon.ReplaceAllStringFunc(htmlDoc, func(s string) string {
			return reHref.ReplaceAllString(s, `href="`+escaped+`"`)
		})
	}

	return insertIntoHead(htmlDoc, `<link rel="icon" href="`+escaped+`">`)
}

// upsertMetaTag updates or inserts a meta tag in htmlDoc for attrKey/attrValue with content and returns the updated HTML string.
func upsertMetaTag(htmlDoc, attrKey, attrValue, content string) string {
	if strings.TrimSpace(content) == "" {
		return htmlDoc
	}

	escapedContent := html.EscapeString(content)
	escapedAttr := html.EscapeString(attrValue)
	selector := metaTagSelector{attrKey: attrKey, attrValue: attrValue}
	re, ok := reMetaTags[selector]
	if !ok {
		re = compileMetaTagRegexp(attrKey, attrValue)
	}

	if re.MatchString(htmlDoc) {
		return re.ReplaceAllStringFunc(htmlDoc, func(s string) string {
			if reMetaContent.MatchString(s) {
				return reMetaContent.ReplaceAllString(s, `content="`+escapedContent+`"`)
			}
			return strings.TrimSuffix(s, ">") + ` content="` + escapedContent + `">`
		})
	}

	snippet := fmt.Sprintf(`<meta %s="%s" content="%s">`, attrKey, escapedAttr, escapedContent)
	return insertIntoHead(htmlDoc, snippet)
}

// compileMetaTagRegexp compiles the selector used to find a metadata tag.
func compileMetaTagRegexp(attrKey, attrValue string) *regexp.Regexp {
	pattern := fmt.Sprintf(`(?i)<meta[^>]*\b%[1]s="%[2]s"[^>]*>`, attrKey, regexp.QuoteMeta(attrValue))
	return regexp.MustCompile(pattern)
}

// insertIntoHead inserts snippet before the closing head tag in htmlDoc and returns the updated HTML string.
func insertIntoHead(htmlDoc, snippet string) string {
	if reHeadClose.MatchString(htmlDoc) {
		return reHeadClose.ReplaceAllString(htmlDoc, snippet+"</head>")
	}
	return snippet + htmlDoc
}

// insertHeadHTML inserts raw metadata-owned head markup into htmlDoc and returns the updated HTML string.
func insertHeadHTML(htmlDoc string, snippet string) string {
	if strings.TrimSpace(snippet) == "" {
		return htmlDoc
	}
	return insertIntoHead(htmlDoc, snippet)
}

// replaceRootFallback places metadata-owned no-JavaScript fallback content inside the SPA root.
func replaceRootFallback(htmlDoc string, fallbackHTML string) string {
	if strings.TrimSpace(fallbackHTML) == "" {
		return htmlDoc
	}
	if reRootContainer.MatchString(htmlDoc) {
		return reRootContainer.ReplaceAllString(htmlDoc, `<div id="root">`+fallbackHTML+`</div>`)
	}
	return htmlDoc
}
