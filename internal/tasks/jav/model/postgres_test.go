package model

import (
	"testing"
	"unicode"

	gconfig "github.com/Laisky/go-config/v2"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"
)

func TestGeneratedFoldRanges(t *testing.T) {
	expected := map[rune]rune{}
	var last rune = -1
	for _, r := range mongo6FoldRanges {
		require.Greater(t, r.lo, last)
		require.GreaterOrEqual(t, r.hi, r.lo)
		require.Positive(t, r.step)
		for c := r.lo; c <= r.hi; c += r.step {
			expected[c] = c + r.delta
		}
		last = r.hi
	}
	for c := rune(0); c <= unicode.MaxRune; c++ {
		v, ok := expected[c]
		if !ok {
			v = c
		}
		if got := foldRune(c); got != v {
			t.Fatalf("fold mismatch for synthetic U+%04X", c)
		}
	}
	// Current Go Unicode folds these pairs which Mongo 6.0.28 does not.
	require.NotEqual(t, foldRune('ა'), foldRune('Ა'))
	require.Equal(t, foldRune('K'), foldRune('k'))
	require.Equal(t, foldRune('ς'), foldRune('Σ'))
}

func TestStructuredCatalogConfig(t *testing.T) {
	const prefix = "db.jav.postgres."
	const secret = "synthetic:/@#%+ pass"
	for key, value := range map[string]string{"host": "::1", "port": "5432", "database": "fixture db", "user": "fixture:user", "password": secret, "sslmode": "disable"} {
		prior := gconfig.S.Get(prefix + key)
		gconfig.S.Set(prefix+key, value)
		t.Cleanup(func() { gconfig.S.Set(prefix+key, prior) })
	}
	dsn, e := configuredCatalogDSN()
	require.NoError(t, e)
	cfg, e := pgxpool.ParseConfig(dsn)
	require.NoError(t, e)
	require.Equal(t, "::1", cfg.ConnConfig.Host)
	require.Equal(t, "fixture db", cfg.ConnConfig.Database)
	require.Equal(t, "fixture:user", cfg.ConnConfig.User)
	require.Equal(t, secret, cfg.ConnConfig.Password)
	require.Nil(t, cfg.ConnConfig.TLSConfig)
	for _, mode := range []string{"", "prefer", "unexpected"} {
		gconfig.S.Set(prefix+"sslmode", mode)
		dsn, e = configuredCatalogDSN()
		require.Error(t, e)
		require.Empty(t, dsn)
		require.NotContains(t, e.Error(), secret)
	}
	_, e = OpenPostgresCatalog(t.Context(), "postgresql://invalid:"+secret+"@%")
	require.EqualError(t, e, "invalid catalog PostgreSQL settings")
}
