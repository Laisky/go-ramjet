package config

import (
	"testing"

	gconfig "github.com/Laisky/go-config/v2"
	"github.com/stretchr/testify/require"
)

// TestSetupConfigFreeModelIntervals checks the startup defaults and explicit settings.
func TestSetupConfigFreeModelIntervals(t *testing.T) {
	intValue := func(n int) *int { return &n }
	previousShared, previousConfig := gconfig.Shared, Config
	t.Cleanup(func() { gconfig.Shared, Config = previousShared, previousConfig })
	for _, tc := range []struct {
		name  string
		value *int
		want  int
	}{
		{name: "omitted", want: 3},
		{name: "legacy explicit one", value: intValue(1), want: 1},
		{name: "explicit eight", value: intValue(8), want: 8},
		{name: "explicit zero", value: intValue(0), want: 0},
		{name: "explicit negative", value: intValue(-1), want: -1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			gconfig.Shared = gconfig.New()
			gconfig.Shared.Set("openai.token", "synthetic-shared")
			if tc.value != nil {
				gconfig.Shared.Set("openai.rate_limit_image_models_interval_secs", *tc.value)
			}
			require.NoError(t, SetupConfig())
			require.Equal(t, tc.want, Config.RateLimitFreeModelsIntervalSeconds)
			require.Equal(t, 600, Config.RateLimitExpensiveModelsIntervalSeconds)
		})
	}
}
