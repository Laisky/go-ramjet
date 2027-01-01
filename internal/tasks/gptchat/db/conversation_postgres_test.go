package db

import (
	"testing"

	gconfig "github.com/Laisky/go-config/v2"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"
)

func TestStructuredConversationPostgresConfig(t *testing.T) {
	const prefix = "db.openai.conversation_postgres."
	const secret = "synthetic:$?/@#%+ pass"
	for key, value := range map[string]string{
		"host": "::1", "port": "5432", "database": "fixture db", "user": "fixture:user", "password": secret, "sslmode": "disable",
	} {
		prior := gconfig.Shared.Get(prefix + key)
		gconfig.Shared.Set(prefix+key, value)
		t.Cleanup(func() { gconfig.Shared.Set(prefix+key, prior) })
	}
	dsn, e := configuredPostgresDSN()
	require.NoError(t, e)
	cfg, e := pgxpool.ParseConfig(dsn)
	require.NoError(t, e)
	require.Equal(t, "::1", cfg.ConnConfig.Host)
	require.Equal(t, "fixture db", cfg.ConnConfig.Database)
	require.Equal(t, "fixture:user", cfg.ConnConfig.User)
	require.Equal(t, secret, cfg.ConnConfig.Password)
	require.Nil(t, cfg.ConnConfig.TLSConfig)
	for _, mode := range []string{"", "prefer", "unexpected"} {
		gconfig.Shared.Set(prefix+"sslmode", mode)
		dsn, e = configuredPostgresDSN()
		require.Error(t, e)
		require.Empty(t, dsn)
		require.NotContains(t, e.Error(), secret)
	}
	_, e = OpenPostgresConversationStore(t.Context(), "postgresql://invalid:"+secret+"@%")
	require.Error(t, e)
	require.NotContains(t, e.Error(), secret)
	require.Equal(t, "invalid conversation PostgreSQL settings", e.Error())
}

func TestDefaultConversationBackendNeedsNoPostgres(t *testing.T) {
	key := "db.openai.conversation_backend"
	prior := gconfig.Shared.Get(key)
	gconfig.Shared.Set(key, "")
	t.Cleanup(func() {
		gconfig.Shared.Set(key, prior)
		conversationAuthority.Lock()
		conversationAuthority.mode = ""
		conversationAuthority.Unlock()
	})
	require.NoError(t, VerifyConversationBackend(t.Context()))
	require.Equal(t, "mongo", selectedConversationMode())
	gconfig.Shared.Set(key, "postgres")
	require.ErrorContains(t, VerifyConversationBackend(t.Context()), "requires restart")
	require.Equal(t, "mongo", selectedConversationMode())
}
