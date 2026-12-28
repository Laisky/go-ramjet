package http

import (
	"context"
	"errors"
	"net/http"
	"os"
	"time"

	glog "github.com/Laisky/go-utils/v7/log"
	"github.com/Laisky/zap"
	"github.com/gin-gonic/gin"
	"github.com/jinzhu/copier"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/db"
	"github.com/Laisky/go-ramjet/library/log"
	"github.com/Laisky/go-ramjet/library/web"
	"github.com/Laisky/go-ramjet/library/writerdrain"
)

var (
	conservationDrain          = writerdrain.New()
	errConservationDrainPaused = errors.New("audit writer paused")
)

// StartConservationDrainControl opens an explicitly configured private Unix
// socket. Unconfigured deployments do not expose a new control endpoint.
func StartConservationDrainControl() error {
	_, err := startConservationDrainControl(conservationDrain, os.Getenv("RAMJET_AUDIT_DRAIN_SOCKET"), os.Getenv("RAMJET_AUDIT_DRAIN_START_UNTIL"))
	return err
}

func startConservationDrainControl(gate *writerdrain.Gate, path, startUntil string) (*writerdrain.Control, error) {
	if path == "" {
		if startUntil != "" {
			return nil, errors.New("startup drain requires private control socket")
		}
		return nil, nil
	}
	if startUntil != "" {
		until, err := time.Parse(time.RFC3339, startUntil)
		if err != nil {
			return nil, errors.New("invalid startup drain deadline")
		}
		// Expired operational settings must not strand a later restart. The
		// operator observes the new process/lease and aborts stale migration.
		if until.After(time.Now()) {
			if _, err = gate.Pause(until); err != nil {
				return nil, err
			}
		}
	}
	return gate.ListenUnix(path)
}

func rejectConservationDrain(ctx *gin.Context) {
	ctx.Header("Retry-After", "5")
	ctx.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{"error": "audit_writer_paused"})
}

// SaveLlmConservationHandler records a caller-reported conversation in the audit
// collection.
//
// The answer is caller-supplied and the endpoint is unauthenticated, so it is
// stored for audit only and never put in llmRespCache: only the chat endpoint,
// which produced its answer itself, caches answers. The audit write runs in the
// background; ctx is the gin context of the request.
func SaveLlmConservationHandler(ctx *gin.Context) {
	lease, ok := conservationDrain.Admit()
	if !ok {
		rejectConservationDrain(ctx)
		return
	}
	defer lease.Done()
	req := new(LLMConservationReq)
	if err := ctx.BindJSON(req); web.AbortErr(ctx, err) {
		return
	}

	freq := new(FrontendReq)
	if err := copier.Copy(freq, req); web.AbortErr(ctx, err) {
		return
	}

	logger, persist := conservationLogger(), persistConservation
	lease.Go(func() { persist(logger, freq, req.Response, req.Reasoning) })
}

// persistConservation stores one conversation for both audit-producing paths.
// It is a package variable so tests can observe the
// write without a database or a goroutine that outlives them.
var persistConservation = saveLLMConservation

// conservationLogger returns the named process logger used by saveLLMConservation.
// Callers evaluate it as an argument of the go statement, so it is resolved on the
// calling goroutine and the detached goroutine never reads the mutable global
// log.Logger. It takes no parameters and returns the "save_llm" logger.
func conservationLogger() glog.Logger {
	return log.Logger.Named("save_llm")
}

// saveLLMConservation persists the exchange to the openai conservations collection.
// It does not touch llmRespCache; the chat endpoint caches its own answers through
// storeCachedResponse, which applies the shared responseCacheAllowed policy.
// logger receives all diagnostics and must be resolved by the caller before the
// goroutine is spawned; req is the frontend request, respContent the final answer,
// and reasoning the optional reasoning text. It returns nothing; every failure is
// logged.
func saveLLMConservation(logger glog.Logger, req *FrontendReq, respContent string, reasoning string) {
	if req == nil {
		logger.Debug("skip saving conservation for empty request")
		return
	}

	if len(req.Messages) == 0 {
		logger.Debug("skip saving conservation for request without messages")
		return
	}

	// save to db
	openaidb, err := db.GetOpenaiDB()
	if err != nil {
		conservationDrain.RecordFailure()
		logger.Error("get openai db", zap.Error(err))
		return
	}

	docu := &db.OpenaiConservation{
		Model:      req.Model,
		MaxTokens:  req.MaxTokens,
		Completion: respContent,
		Reasoning:  reasoning,
	}
	for _, msg := range req.Messages {
		docu.Prompt = append(docu.Prompt, db.OpenaiMessage{
			Role:    msg.Role.String(),
			Content: msg.Content.String(),
		})
	}

	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()

	ret, err := openaidb.GetCol("conservations").InsertOne(ctx, docu)
	if err != nil {
		conservationDrain.RecordFailure()
		logger.Error("insert conservation", zap.Error(err))
		return
	}

	logger.Debug("save conservation", zap.Any("id", ret.InsertedID))
}
