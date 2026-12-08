package log

import (
	"strconv"

	gutils "github.com/Laisky/go-utils/v7"
)

// LegacyTraceID returns just the decoded hexadecimal trace ID for log correlation.
// The raw header, span IDs and flags are not log fields. Invalid IDs return empty.
func LegacyTraceID(header gutils.JaegerTracingID) string {
	traceID, _, _, _, err := header.Parse()
	if err != nil {
		return ""
	}
	return strconv.FormatUint(traceID, 16)
}
