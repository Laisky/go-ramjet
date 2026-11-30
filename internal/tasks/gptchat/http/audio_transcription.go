package http

import (
	"bytes"
	"io"
	"mime"
	"net/http"
	"net/url"

	"github.com/Laisky/errors/v2"
	"github.com/gin-gonic/gin"
)

const transcriptionBodyLimit = (25 << 20) + (64 << 10)

// AudioTranscriptionHandler forwards a bounded multipart request to One API
// after verifying that the caller supplies the key. One API validates the model
// and multipart fields; no local allowlist or billing applies to BYOK.
func AudioTranscriptionHandler(ctx *gin.Context) {
	user, ok := mediaInferenceUser(ctx)
	if !ok {
		return
	}

	mediaType, params, err := mime.ParseMediaType(ctx.GetHeader("Content-Type"))
	if err != nil || mediaType != "multipart/form-data" || params["boundary"] == "" {
		ctx.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": "Expected a multipart audio upload"})
		return
	}
	if ctx.Request.ContentLength > transcriptionBodyLimit {
		ctx.AbortWithStatusJSON(http.StatusRequestEntityTooLarge, gin.H{"error": "Audio upload exceeds the size limit"})
		return
	}

	body := http.MaxBytesReader(ctx.Writer, ctx.Request.Body, transcriptionBodyLimit)
	payload, err := io.ReadAll(body)
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			ctx.AbortWithStatusJSON(http.StatusRequestEntityTooLarge, gin.H{"error": "Audio upload exceeds the size limit"})
			return
		}
		ctx.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": "Unable to read audio upload"})
		return
	}
	req := ctx.Request.Clone(ctx.Request.Context())
	req.Body = io.NopCloser(bytes.NewReader(payload))
	req.ContentLength = int64(len(payload))

	target := &url.URL{Scheme: "https", Host: oneAPIHost, Path: "/v1/audio/transcriptions"}
	relayModelRequest(ctx, req, target, mediaInferenceClient(user), user.OpenaiToken)
}
