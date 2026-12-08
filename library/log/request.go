package log

import (
	"context"
	"log/slog"
	"runtime"

	gmw "github.com/Laisky/gin-middlewares/v8"
	glog "github.com/Laisky/go-utils/v7/log"
	"github.com/Laisky/zap"
	"github.com/Laisky/zap/zapcore"
)

// zapHandler routes standard slog calls through the app's existing Zap core.
type zapHandler struct {
	logger glog.Logger
	zap    *zap.Logger
}

// Slog projects logger into the middleware API while keeping the app's Zap core and hooks.
func Slog(logger glog.Logger) *slog.Logger {
	return slog.New(newZapHandler(logger))
}

// newZapHandler converts a concrete or decorated app logger without changing its fields.
func newZapHandler(logger glog.Logger) zapHandler {
	if ready, ok := logger.(interface{ Zap() *zap.Logger }); ok {
		return zapHandler{logger: logger, zap: ready.Zap()}
	}
	return zapHandler{logger: logger, zap: logger.WithOptions().Zap()}
}

// GetLogger returns the native logger associated with ctx, including request fields.
func GetLogger(ctx context.Context) glog.Logger {
	if logger, ok := gmw.LoggerFromContext(ctx); ok {
		if handler, ok := logger.Handler().(zapHandler); ok {
			return handler.logger
		}
	}
	return glog.Shared.Named("gin")
}

// SetLogger attaches logger to ctx and updates the request in place for Gin callers.
func SetLogger(ctx context.Context, logger glog.Logger) context.Context {
	return gmw.SetLogger(ctx, Slog(logger))
}

// zapLevel maps slog levels without using Zap levels that terminate the process.
func zapLevel(level slog.Level) zapcore.Level {
	switch {
	case level >= slog.LevelError:
		return zap.ErrorLevel
	case level >= slog.LevelWarn:
		return zap.WarnLevel
	case level >= slog.LevelInfo:
		return zap.InfoLevel
	default:
		return zap.DebugLevel
	}
}

// Enabled checks the app's level before creating a Zap event.
func (h zapHandler) Enabled(_ context.Context, level slog.Level) bool {
	return h.logger.Core().Enabled(zapLevel(level))
}

// Handle forwards an event, preserving its timestamp, source and attributes.
func (h zapHandler) Handle(_ context.Context, record slog.Record) error {
	entry := h.zap.Check(zapLevel(record.Level), record.Message)
	if entry == nil {
		return nil
	}
	entry.Time = record.Time
	if record.PC != 0 && entry.Caller.Defined {
		frames := runtime.CallersFrames([]uintptr{record.PC})
		frame, _ := frames.Next()
		entry.Caller = zapcore.NewEntryCaller(frame.PC, frame.File, frame.Line, frame.File != "")
	}
	fields := make([]zap.Field, 0, record.NumAttrs())
	record.Attrs(func(a slog.Attr) bool {
		fields = appendAttr(fields, a)
		return true
	})
	entry.Write(fields...)
	return nil
}

// appendAttr maps typed values and preserves named and inline groups.
func appendAttr(dst []zap.Field, a slog.Attr) []zap.Field {
	if a.Equal(slog.Attr{}) {
		return dst
	}
	v := a.Value.Resolve()
	if v.Kind() == slog.KindGroup {
		if a.Key == "" {
			for _, child := range v.Group() {
				dst = appendAttr(dst, child)
			}
			return dst
		}
		group := make([]zap.Field, 0, len(v.Group()))
		for _, child := range v.Group() {
			group = appendAttr(group, child)
		}
		if len(group) == 0 {
			return dst
		}
		return append(dst, zap.Dict(a.Key, group...))
	}
	return append(dst, zap.Any(a.Key, v.Any()))
}

// WithAttrs derives a handler without changing existing loggers.
func (h zapHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	fields := make([]zap.Field, 0, len(attrs))
	for _, a := range attrs {
		fields = appendAttr(fields, a)
	}
	return newZapHandler(h.logger.With(fields...))
}

// WithGroup scopes subsequent fields to a named group.
func (h zapHandler) WithGroup(name string) slog.Handler {
	if name == "" {
		return h
	}
	return newZapHandler(h.logger.With(zap.Namespace(name)))
}
