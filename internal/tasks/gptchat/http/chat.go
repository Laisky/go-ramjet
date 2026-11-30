package http

import (
	"context"
	"time"

	gutils "github.com/Laisky/go-utils/v6"
)

var (
	// dataReg = regexp.MustCompile(`^data: (.*)$`)
	// llmRespCache cache llm response to quick response
	llmRespCache = gutils.NewExpCache[string](context.Background(), time.Second*3)
)

func (r *FrontendReq) fillDefault() {
	r.MaxTokens = gutils.OptionalVal(&r.MaxTokens, 500)
	r.Temperature = gutils.OptionalVal(&r.Temperature, 1)
	r.TopP = gutils.OptionalVal(&r.TopP, 1)
	r.N = gutils.OptionalVal(&r.N, 1)
	r.Model = gutils.OptionalVal(&r.Model, ChatModel())
	// r.BestOf = gutils.OptionalVal(&r.BestOf, 1)
}
