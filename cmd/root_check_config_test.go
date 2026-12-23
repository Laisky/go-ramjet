package cmd

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// TestCheckConfigCommand verifies the real root command in fresh processes,
// checking valid legacy YAML, duplicate keys, and missing files without starting services.
func TestCheckConfigCommand(t *testing.T) {
	if path := os.Getenv("RAMJET_TEST_CHECK_CONFIG_PATH"); path != "" {
		os.Args = []string{"go-ramjet", "--check-config", "--config", path}
		Execute()
		return
	}

	for _, tc := range []struct {
		name, content string
		wantError     bool
	}{
		{name: "valid", content: "tasks:\n  postgres:\n    encrypted_dbs: []\n"},
		{name: "duplicate", content: "private-test-marker: true\nprivate-test-marker: false\n", wantError: true},
		{name: "missing", wantError: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "settings.yml")
			if tc.content != "" {
				require.NoError(t, os.WriteFile(path, []byte(tc.content), 0o600))
			}
			ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
			defer cancel()
			command := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestCheckConfigCommand$")
			command.Env = append(os.Environ(), "RAMJET_TEST_CHECK_CONFIG_PATH="+path)
			output, err := command.CombinedOutput()
			require.NoError(t, ctx.Err(), string(output))
			if tc.wantError {
				require.Error(t, err)
				require.Contains(t, string(output), "settings file could not be loaded")
				require.NotContains(t, string(output), "private-test-marker")
				require.NotContains(t, string(output), path)
			} else {
				require.NoError(t, err, string(output))
			}
			require.NotContains(t, string(output), "running...")
		})
	}
}
