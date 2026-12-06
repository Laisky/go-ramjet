package http

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/Laisky/errors/v2"
	gmw "github.com/Laisky/gin-middlewares/v8"
	"github.com/Laisky/go-utils/v7/json"
	"github.com/Laisky/zap"
	"github.com/gin-gonic/gin"

	ramjetlog "github.com/Laisky/go-ramjet/library/log"
	"github.com/Laisky/go-ramjet/library/web"
)

func req2CacheKey(req *FrontendReq) (string, error) {
	if req == nil {
		return "", errors.New("empty frontend request")
	}

	data, err := json.Marshal(req)
	if err != nil {
		return "", errors.Wrap(err, "marshal req")
	}

	hashed := sha1.Sum(data)
	return hex.EncodeToString(hashed[:]), nil
}

// streamHeartbeatInterval is the period between SSE heartbeats for most clients.
var streamHeartbeatInterval = 10 * time.Second

// safariStreamHeartbeatInterval is the shorter heartbeat period used for Safari,
// which drops idle event streams sooner.
var safariStreamHeartbeatInterval = 5 * time.Second

// enableHeartBeatForStreamReq starts periodic SSE heartbeat frames on the response
// of a streaming request; Safari clients also get one heartbeat immediately.
//
// Periodic heartbeats are SSE comment frames, which spec-compliant clients ignore,
// so they never surface as events. Every frame is written under the gin-middlewares
// context lock, so it never interleaves with stream chunks written under the same
// lock; a periodic frame is skipped while that lock is busy. Heartbeats stop when
// the request context ends or when the returned stop func is called.
//
// Parameters:
//   - gctx: Gin context of the streaming request; its writer lock must be installed.
//
// It returns stop, which ends the heartbeats and waits until the heartbeat goroutine
// has exited, so nothing is written after stop returns. The goroutine never blocks
// on the writer lock, so stop cannot hang even if a writer panicked while holding
// it. Call stop before writing the terminal [DONE] frame and before the handler
// returns. Calling stop more than once is safe.
func enableHeartBeatForStreamReq(gctx *gin.Context) (stop func()) {
	ctx := gmw.Ctx(gctx)
	logger := ramjetlog.GetLogger(gctx)

	if _, err := gmw.GetLockFromCtx(ctx); err != nil {
		logger.Debug("stream heartbeat disabled: no writer lock in context", zap.Error(err))
		return func() {}
	}

	// Detect iOS Safari
	userAgent := gctx.Request.UserAgent()
	isSafari := strings.Contains(userAgent, "Safari") && !strings.Contains(userAgent, "Chrome")

	// Set appropriate heartbeat interval
	heartbeatInterval := streamHeartbeatInterval
	if isSafari {
		heartbeatInterval = safariStreamHeartbeatInterval
	}

	// Send initial heartbeat for Safari
	if isSafari {
		if err := writeStreamHeartbeat(ctx, gctx, safariInitialHeartbeatFrame, true); err != nil {
			logger.Warn("failed to send initial heartbeat", zap.Error(err))
			return func() {}
		}
	}

	heartCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)

		ticker := time.NewTicker(heartbeatInterval)
		defer ticker.Stop()

		for {
			select {
			case <-heartCtx.Done():
				return
			case <-ticker.C:
				if err := writeStreamHeartbeat(heartCtx, gctx, streamHeartbeatFrame, false); err != nil {
					logger.Debug("stop stream heartbeat", zap.Error(err))
					return
				}
			}
		}
	}()

	return sync.OnceFunc(func() {
		cancel()
		<-done
	})
}

const (
	// streamHeartbeatFrame is the periodic keep-alive: an SSE comment frame, which
	// spec-compliant parsers (and the web client) ignore instead of parsing as data.
	streamHeartbeatFrame = ": heartbeat\n\n"
	// safariInitialHeartbeatFrame is the unchanged legacy frame sent once to Safari
	// when the stream starts.
	safariInitialHeartbeatFrame = ": connection established\ndata: [HEARTBEAT]\n\n"
)

// writeStreamHeartbeat writes frame to the response and flushes it while holding
// the gin-middlewares context lock shared with the stream writer.
//
// Parameters:
//   - ctx: Context carrying the gin context and its lock; once it is done the
//     frame is skipped, because the stream is ending.
//   - gctx: Gin context whose writer receives the frame.
//   - frame: Complete SSE frame to write.
//   - wait: Whether to wait for the lock. When false and the lock is busy, the
//     frame is skipped: the stream is writing anyway, and the caller must never
//     block behind a writer that may have panicked while holding the lock.
//
// It returns an error when the lock is unavailable or the write fails.
func writeStreamHeartbeat(ctx context.Context, gctx *gin.Context, frame string, wait bool) error {
	lock, err := gmw.GetLockFromCtx(ctx)
	if err != nil {
		return errors.Wrap(err, "get stream writer lock")
	}

	if wait {
		lock.Lock()
	} else if !lock.TryLock() {
		return nil
	}
	defer lock.Unlock()

	select {
	case <-ctx.Done():
		return nil // the stream is ending; drop the frame
	default:
	}

	if _, err := io.WriteString(gctx.Writer, frame); err != nil {
		return errors.Wrap(err, "write heartbeat frame")
	}
	gctx.Writer.Flush()
	return nil
}

func bodyChecker(body io.ReadCloser) (userReq *FrontendReq, err error) {
	payload, err := io.ReadAll(body)
	if err != nil {
		return nil, errors.Wrap(err, "read request body")
	}

	userReq = new(FrontendReq)
	if err = json.Unmarshal(payload, userReq); err != nil {
		return nil, errors.Wrap(err, "parse request")
	}
	userReq.fillDefault()

	if len(userReq.Messages) == 0 {
		return nil, errors.New("no messages")
	}

	return userReq, err
}

// OneShotChatHandler handle one shot chat request
func OneShotChatHandler(gctx *gin.Context) {
	if hasModelEndpointOverride(gctx.Request.Header) {
		gctx.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": errUnsupportedModelEndpoint.Error()})
		return
	}
	if token, ok := modelAuthorizationToken(gctx.Request.Header); !ok || !isCallerModelToken(token) {
		gctx.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "A caller-provided model API key is required"})
		return
	}
	user, err := getUserByAuthHeader(gctx)
	if web.AbortErr(gctx, err) {
		return
	}
	if !user.BYOK {
		gctx.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": "A caller-owned One API key is required"})
		return
	}

	req := new(OneShotChatRequest)
	if err := gctx.BindJSON(req); web.AbortErr(gctx, err) {
		return
	}

	resp, err := userOneshotChat(gmw.Ctx(gctx), user, "", req.SystemPrompt, req.UserPrompt)
	if web.AbortErr(gctx, err) {
		return
	}

	gctx.JSON(http.StatusOK, gin.H{
		"response": resp,
	})
}
