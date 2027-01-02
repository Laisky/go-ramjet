package tasks

import (
	"strings"
	"time"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

const (
	rendererContentGrace = 4 * time.Second
	rendererContentPoll  = 250 * time.Millisecond
	// Larger snapshots retain the ordinary capture path; repeatedly parsing an
	// already substantial document would increase work without evidence of a shell.
	rendererContentWaitMaxBytes = 1 << 20
)

// rendererShouldAwaitContent reports whether an initially empty document contains
// executable script that could yet populate its body under this task's policy.
// It never changes the network policy, and bounds parsing to the existing DOM limit.
func rendererShouldAwaitContent(snapshot string, allowSubresources bool) bool {
	if len(snapshot) == 0 || len(snapshot) > rendererContentWaitMaxBytes || crawlerHTMLHasContent([]byte(snapshot)) {
		return false
	}
	tokens := html.NewTokenizer(strings.NewReader(snapshot))
	for {
		switch tokens.Next() {
		case html.StartTagToken:
			token := tokens.Token()
			if token.DataAtom != atom.Script {
				continue
			}
			var external bool
			var scriptType string
			for _, attribute := range token.Attr {
				switch attribute.Key {
				case "src":
					external = true
				case "type":
					scriptType = strings.ToLower(strings.TrimSpace(attribute.Val))
				}
			}
			switch scriptType {
			case "", "module", "text/javascript", "application/javascript", "text/ecmascript", "application/ecmascript":
				if !external || allowSubresources {
					return true
				}
			}
		case html.TextToken, html.EndTagToken, html.SelfClosingTagToken, html.CommentToken, html.DoctypeToken:
			// These tokens do not identify an executable opening script tag.
			continue
		case html.ErrorToken:
			return false
		}
	}
}
