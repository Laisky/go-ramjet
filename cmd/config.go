package cmd

import (
	"github.com/Laisky/errors/v2"
	gconfig "github.com/Laisky/go-config/v2"
)

const configEnvPrefix = "RAMJET"

// loadStartupConfig honors the existing config-file selection and never
// falls back to environment-only mode for a missing or invalid file.
func loadStartupConfig(cfg gconfig.Config) error {
	if file := cfg.GetString("config"); file != "" {
		return errors.Wrap(cfg.LoadFromFile(file, gconfig.WithEnvPrefix(configEnvPrefix)), "load config file")
	}
	return errors.Wrap(gconfig.LoadFromEnv(cfg, configEnvPrefix), "load environment configuration")
}
