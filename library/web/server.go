// Package web implements web server.
package web

import (
	"context"
	stderrors "errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/Laisky/errors/v2"
	gmw "github.com/Laisky/gin-middlewares/v8"
	glog "github.com/Laisky/go-utils/v7/log"
	"github.com/Laisky/zap"
	"github.com/gin-gonic/gin"
	"go.opentelemetry.io/otel/trace"

	"github.com/Laisky/go-ramjet/library/log"
)

var (
	Server *gin.Engine
)

func init() {
	Server = gin.New()
	installHTTPMiddleware(Server, log.Logger)
}

// installHTTPMiddleware installs the app-owned logging, tracing, and request policies.
func installHTTPMiddleware(router *gin.Engine, logger glog.Logger) {
	installHTTPMiddlewareWithTracer(router, logger, log.RequestTracer)
}

func installHTTPMiddlewareWithTracer(router *gin.Engine, logger glog.Logger, tracer func() trace.Tracer) {
	router.Use(
		nativeRequestTracing(tracer),
		gin.Recovery(),
		requestTraceMiddleware(logger),
		gmw.NewLoggerMiddleware(
			gmw.WithLoggerMwColored(),
			gmw.WithLevel(slog.LevelDebug),
			gmw.WithLogger(log.Slog(logger)),
		),
		gmw.LockableMw(),
		securityMiddleware,
	)
}

// sameOriginFramingPolicy is the CSP directive that lets only this origin
// frame a response. securityMiddleware sends it as the default policy, and
// every relayed-content policy in untrusted.go includes it, so replacing the
// default policy never relaxes framing.
const sameOriginFramingPolicy = "frame-ancestors 'self'"

// securityMiddleware sets the default security headers on every response and
// continues the chain. Framing is limited to the same origin through both
// X-Frame-Options and CSP frame-ancestors. Referrer-Policy defaults to
// strict-origin-when-cross-origin and keeps any value set before the engine
// ran: normalizeHandler sets no-referrer for URLs carrying SSO credentials.
func securityMiddleware(c *gin.Context) {
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("X-Frame-Options", "SAMEORIGIN")
	c.Header("Content-Security-Policy", sameOriginFramingPolicy)
	if c.Writer.Header().Get("Referrer-Policy") == "" {
		c.Header("Referrer-Policy", "strict-origin-when-cross-origin")
	}
	c.Next()
}

type normalizeHandler struct {
	handler http.Handler
}

// ServeHTTP normalizes the request URL in r and forwards it to h.handler, returning no value.
func (h *normalizeHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if redactSSOQuery(r) {
		// The response policy applies before parser-initiated asset requests, unlike JS URL scrubbing.
		w.Header().Set("Referrer-Policy", "no-referrer")
	}
	redactSSOReferer(r)
	// Nginx's proxy_pass might merge the prefix with the next component
	// if trailing slashes are mismatched.
	// e.g., /gptchat/version -> /gptchatversion
	if strings.HasPrefix(r.URL.Path, "/gptchat") &&
		!strings.HasPrefix(r.URL.Path, "/gptchat/") {
		r.URL.Path = "/gptchat/" + strings.TrimPrefix(r.URL.Path, "/gptchat")
	}

	// Nginx's proxy_pass might also duplicate the location prefix.
	// e.g., /gptchat/favicon.ico -> /gptchat/gptchat/favicon.ico
	// Normalize /{task}/{task}/... -> /{task}/...
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/"), "/")
	if len(parts) >= 2 && parts[0] != "" && parts[0] == parts[1] {
		if len(parts) == 2 {
			r.URL.Path = "/" + parts[0] + "/"
		} else {
			r.URL.Path = "/" + parts[0] + "/" + strings.Join(parts[2:], "/")
		}
	}
	h.handler.ServeHTTP(w, r)
}

// RunServer starts the HTTP server on the provided address and blocks until it exits, returning no value.
func RunServer(addr string) {
	if err := RunServerContext(context.Background(), addr); err != nil {
		log.Logger.Panic("Server exit", zap.Error(err))
	}
}

// RunServerContext serves requests until cancellation, then bounds graceful draining.
func RunServerContext(ctx context.Context, addr string) error {
	if err := gmw.EnableMetric(Server); err != nil {
		log.Logger.Panic("enable metrics", zap.Error(err))
	}

	Server.Any("/health", func(ctx *gin.Context) {
		ctx.String(http.StatusOK, "hello, world")
	})

	if err := LoadSiteMetadataFromSettings(); err != nil {
		log.Logger.Error("load site metadata", zap.Error(err))
	}

	// Register SPA if built assets exist.
	// This does not affect existing task routes, because the fallback only triggers on NoRoute.
	_ = TryRegisterDefaultSPA(Server)

	httpSrv := &http.Server{
		Addr:         addr,
		Handler:      &normalizeHandler{handler: Server},
		ReadTimeout:  30 * time.Minute,
		WriteTimeout: 30 * time.Minute,
		IdleTimeout:  300 * time.Second,
	}

	log.Logger.Info("listening on http", zap.String("addr", addr))
	return serveUntilCanceled(ctx, httpSrv)
}

// serveUntilCanceled stops HTTP admission on cancellation and waits for bounded draining.
func serveUntilCanceled(ctx context.Context, server *http.Server) error {
	done := make(chan struct{})
	drained := make(chan error, 1)
	go func() {
		select {
		case <-ctx.Done():
			shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			if err := server.Shutdown(shutdownCtx); err != nil {
				if closeErr := server.Close(); closeErr != nil {
					drained <- errors.Wrap(closeErr, "close HTTP server")
					return
				}
				drained <- errors.Wrap(err, "drain HTTP server")
				return
			}
			drained <- nil
		case <-done:
			drained <- nil
		}
	}()
	err := server.ListenAndServe()
	close(done)
	if drainErr := <-drained; drainErr != nil {
		return drainErr
	}
	if err != nil && !stderrors.Is(err, http.ErrServerClosed) {
		return errors.Wrap(err, "serve HTTP")
	}
	return nil
}
