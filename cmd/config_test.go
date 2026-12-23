package cmd

import (
	"os"
	"path/filepath"
	"testing"

	gconfig "github.com/Laisky/go-config/v2"
	"github.com/spf13/pflag"
	"github.com/stretchr/testify/require"

	"github.com/Laisky/go-ramjet/library/web"
)

func startupTestConfig(t *testing.T, args ...string) gconfig.Config {
	t.Helper()
	cfg := gconfig.New()
	flags := pflag.NewFlagSet("go-ramjet", pflag.ContinueOnError)
	flags.StringP("config", "c", "/etc/go-ramjet/settings.yml", "")
	flags.Bool("debug", false, "")
	flags.StringSliceP("task", "t", []string{}, "")
	require.NoError(t, flags.Parse(args))
	require.NoError(t, cfg.BindPFlags(flags))
	return cfg
}

func TestStartupConfigFileOnly(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	require.NoError(t, os.WriteFile(file, []byte("server:\n  addr: localhost:12345\n  jwt_secret: file-test-secret\ndebug: true\ntask: [heartbeat]\n"), 0o600))
	cfg := startupTestConfig(t, "--config", file)
	t.Setenv("UNRELATED_SERVER__ADDR", "bad-addr")
	require.NoError(t, loadStartupConfig(cfg))
	require.Equal(t, "localhost:12345", cfg.GetString("server.addr"))
	require.Equal(t, "file-test-secret", cfg.GetString("server.jwt_secret"))
	require.True(t, cfg.GetBool("debug"))
	require.Equal(t, []string{"heartbeat"}, cfg.GetStringSlice("task"))
}

func TestStartupConfigFileEnvironmentAndFlags(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	require.NoError(t, os.WriteFile(file, []byte("server:\n  addr: localhost:12345\n  jwt_secret: file-test-secret\ntasks:\n  heartbeat:\n    interval: 42\ndebug: true\ntask: [heartbeat]\n"), 0o600))
	t.Setenv("RAMJET_SERVER__ADDR", "127.0.0.1:54321")
	t.Setenv("RAMJET_SERVER__JWT_SECRET", "0000123")
	t.Setenv("RAMJET_DEBUG", "false")
	t.Setenv("RAMJET__TASK", `["crawler"]`)
	cfg := startupTestConfig(t, "--config", file)
	require.NoError(t, loadStartupConfig(cfg))
	require.Equal(t, "127.0.0.1:54321", cfg.GetString("server.addr"))
	require.Equal(t, "0000123", cfg.GetString("server.jwt_secret"))
	require.Equal(t, 42, cfg.GetInt("tasks.heartbeat.interval"))
	require.False(t, cfg.GetBool("debug"))
	require.Equal(t, []string{"crawler"}, cfg.GetStringSlice("task"))

	cfg = startupTestConfig(t, "--config", file, "--debug", "--task", "heartbeat")
	require.NoError(t, loadStartupConfig(cfg))
	require.True(t, cfg.GetBool("debug"))
	require.Equal(t, []string{"heartbeat"}, cfg.GetStringSlice("task"))
}

func TestStartupConfigEnvironmentOnly(t *testing.T) {
	t.Setenv("RAMJET_SERVER__ADDR", "127.0.0.1:54321")
	t.Setenv("RAMJET_SERVER__JWT_SECRET", "synthetic-only")
	t.Setenv("RAMJET__TASK", `["heartbeat","arweave"]`)
	t.Setenv("RAMJET__WEB__SITES", `[{"id":"test","hosts":["test.invalid"],"path_prefixes":["/test"],"title":"Test"}]`)
	// A parent JSON object expresses legacy keys containing a hyphen, while
	// the environment name itself remains valid for 1Password and Compose.
	t.Setenv("RAMJET__TASKS", `{"elasticsearch-v2":{"aliases":{"interval":42}},"heartbeat":{"interval":10}}`)
	cfg := startupTestConfig(t, "--config=")
	require.NoError(t, loadStartupConfig(cfg))
	require.Equal(t, "127.0.0.1:54321", cfg.GetString("server.addr"))
	require.Equal(t, "synthetic-only", cfg.GetString("server.jwt_secret"))
	require.Equal(t, []string{"heartbeat", "arweave"}, cfg.GetStringSlice("task"))
	require.Equal(t, 42, cfg.GetInt("tasks.elasticsearch-v2.aliases.interval"))
	require.Equal(t, 10, cfg.GetInt("tasks.heartbeat.interval"))
	var sites []web.SiteConfig
	require.NoError(t, cfg.UnmarshalKey("web.sites", &sites))
	require.Equal(t, []web.SiteConfig{{ID: "test", Hosts: []string{"test.invalid"}, PathPrefixes: []string{"/test"}, Title: "Test"}}, sites)
}

func TestStartupConfigDoesNotIgnoreBadFile(t *testing.T) {
	t.Setenv("RAMJET_SERVER__ADDR", "127.0.0.1:54321")
	path := filepath.Join(t.TempDir(), "missing.yml")
	cfg := startupTestConfig(t, "--config", path)
	require.Error(t, loadStartupConfig(cfg))
	require.NoError(t, os.WriteFile(path, []byte("server: [broken"), 0o600))
	cfg = startupTestConfig(t, "--config", path)
	require.Error(t, loadStartupConfig(cfg))
}

func TestStartupConfigMalformedEnvironment(t *testing.T) {
	t.Setenv("RAMJET__WEB__SITES", `{synthetic-secret malformed JSON`)
	cfg := startupTestConfig(t, "--config=")
	err := loadStartupConfig(cfg)
	require.ErrorContains(t, err, "RAMJET__WEB__SITES")
	require.NotContains(t, err.Error(), "synthetic-secret")
}

// A deployed settings file once accumulated conflicting encrypted_dbs keys
// after its previous process started. Reject both ambiguous file-only and
// overlay startup; the canonical configuration must contain one mapping.
func TestStartupConfigRejectsDuplicateEncryptedDBs(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	first := "tasks:\n  postgres:\n    encrypted_dbs:\n      - host: test.invalid\n        port: 5432\n        database: synthetic\n        password: first-fixture\n"
	duplicate := "    encrypted_dbs:\n      - host: test.invalid\n        port: 5432\n        database: synthetic\n        password: second-fixture\n"
	require.NoError(t, os.WriteFile(file, []byte(first+duplicate), 0o600))
	cfg := startupTestConfig(t, "--config", file)
	require.Error(t, loadStartupConfig(cfg))
	t.Setenv("RAMJET_SERVER__ADDR", "127.0.0.1:54321")
	cfg = startupTestConfig(t, "--config", file)
	require.Error(t, loadStartupConfig(cfg))
	require.NoError(t, os.WriteFile(file, []byte(first), 0o600))
	cfg = startupTestConfig(t, "--config", file)
	require.NoError(t, loadStartupConfig(cfg))
	var dbs []map[string]interface{}
	require.NoError(t, cfg.UnmarshalKey("tasks.postgres.encrypted_dbs", &dbs))
	require.Len(t, dbs, 1)
	require.Equal(t, "test.invalid", dbs[0]["host"])
	require.Equal(t, "synthetic", dbs[0]["database"])
	require.Equal(t, "first-fixture", dbs[0]["password"])
}
