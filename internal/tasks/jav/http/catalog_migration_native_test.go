package http

import (
	"context"
	"net"
	"net/http"
	"os"
	"strconv"
	"testing"
	"time"

	gconfig "github.com/Laisky/go-config/v2"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"

	"github.com/Laisky/go-ramjet/internal/tasks/jav/model"
	"github.com/Laisky/go-ramjet/library/db/mongotest"
)

func TestNativeCatalogMigration(t *testing.T) {
	if os.Getenv("RAMJET_JAV_FIXTURE") != "owned-native-synthetic" {
		t.Skip("owned disposable native fixture required")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Minute)
	defer cancel()
	addr := os.Getenv("RAMJET_JAV_MONGO_ADDR")
	host, _, e := net.SplitHostPort(addr)
	require.NoError(t, e)
	require.Equal(t, "127.0.0.1", host)
	dsn := os.Getenv("RAMJET_JAV_PG_DSN")
	cfg, e := pgxpool.ParseConfig(os.Getenv("RAMJET_JAV_RUNTIME_PG_DSN"))
	require.NoError(t, e)
	require.Equal(t, "127.0.0.1", cfg.ConnConfig.Host)
	require.Equal(t, "fixture", cfg.ConnConfig.Database)
	require.Equal(t, "fixture_catalog_runtime", cfg.ConnConfig.User)
	for key, user := range map[string]string{"RAMJET_JAV_PG_DSN": "fixture", "RAMJET_JAV_SCHEMA_PG_DSN": "fixture_catalog_schema", "RAMJET_JAV_IMPORT_PG_DSN": "fixture_catalog_import"} {
		c, err := pgxpool.ParseConfig(os.Getenv(key))
		require.NoError(t, err)
		require.Equal(t, cfg.ConnConfig.Host, c.ConnConfig.Host)
		require.Equal(t, cfg.ConnConfig.Port, c.ConnConfig.Port)
		require.Equal(t, cfg.ConnConfig.Database, c.ConnConfig.Database)
		require.Equal(t, user, c.ConnConfig.User)
	}
	mongoClient, e := mongo.Connect(ctx, options.Client().ApplyURI("mongodb://fixture_root:fixture-root-password@"+addr+"/?authSource=admin"))
	require.NoError(t, e)
	defer mongoClient.Disconnect(ctx)
	source := mongoClient.Database("fixture")
	orig := model.GetDB()
	t.Cleanup(func() { model.SetDB(orig) })
	model.SetDB(mongotest.New(mongoClient, "fixture"))
	gin.SetMode(gin.TestMode)
	useTestSearchCache(t)
	actressID := primitive.NewObjectID()
	_, e = source.Collection("actress").InsertOne(ctx, model.Actress{ID: actressID, Name: "synthetic person", OtherNames: []string{"synthetic person", "alternate"}})
	require.NoError(t, e)
	words := []string{"A", "a", "K", "k", "K", "S", "s", "ſ", "Σ", "σ", "ς", "I", "i", "İ", "ı", "ß", "ẞ", "SS", "É", "é", "é", "東", "æ", "Æ", "ა", "Ა", "a.*b", "[A-Z]", "percent%underscore_", "line\nnext", "a\x00b", `a\db`, `{"$gt":""}`, ""}
	for i := 0; i < 40; i++ {
		words = append(words, "batch-"+strconv.Itoa(i))
	}
	// Reverse ObjectID ordering of the fulltext records relative to insert
	// order: source first-30 behavior is not accidentally due to _id order.
	ids := make([]primitive.ObjectID, len(words))
	for i := range ids {
		ids[i] = primitive.NewObjectID()
	}
	movieIDs := make([]primitive.ObjectID, len(words))
	var movieDocs, wordDocs []any
	for i, word := range words {
		id := primitive.NewObjectID()
		movieIDs[i] = id
		movieDocs = append(movieDocs, model.Movie{ID: id, Name: word, Actresses: []primitive.ObjectID{actressID}, Tags: []string{"synthetic"}, Descriptions: []string{"neutral description"}})
		wordDocs = append(wordDocs, model.Fulltext{ID: ids[len(ids)-1-i], Word: word, Movies: []primitive.ObjectID{id}})
	}
	_, e = source.Collection("movies").InsertMany(ctx, movieDocs)
	require.NoError(t, e)
	_, e = source.Collection("fulltext").InsertMany(ctx, wordDocs)
	require.NoError(t, e)
	_, e = source.Collection("fulltext").InsertMany(ctx, []any{
		bson.D{{Key: "_id", Value: primitive.NewObjectID()}, {Key: "word", Value: nil}},
		bson.D{{Key: "_id", Value: primitive.NewObjectID()}},
		bson.D{{Key: "_id", Value: primitive.NewObjectID()}, {Key: "word", Value: "missinglink"}, {Key: "movies", Value: bson.A{primitive.NewObjectID()}}},
	})
	require.NoError(t, e)
	queries := []string{"", "k", "K", "s", "ſ", "Σ", "ς", "i", "İ", "ß", "SS", "É", "é", "東", "ა", "Ა", ".*", "[a-z]", "%", "_", `\d`, `{"$gt":""}`, "line\n", "a", "b", "batch", "no match", "missinglink"}
	expected := map[string][]model.Fulltext{}
	codes := map[string][]string{}
	statuses := map[string]int{}
	for _, q := range queries {
		rows, e := model.SearchFulltext(ctx, q)
		require.NoError(t, e)
		expected[q] = rows
		status, found := searchCodes(t, q)
		statuses[q] = status
		codes[q] = found
	}
	require.Len(t, expected["batch"], 30)
	for i, row := range expected["batch"] {
		require.Equal(t, "batch-"+strconv.Itoa(i), row.Word)
	}
	require.Len(t, expected["Ა"], 1)
	require.Equal(t, "Ა", expected["Ა"][0].Word)
	require.NotEqual(t, http.StatusOK, statuses["missinglink"])
	store, e := model.OpenPostgresCatalog(ctx, os.Getenv("RAMJET_JAV_IMPORT_PG_DSN"))
	require.NoError(t, e)
	defer store.Close()
	schemaStore, e := model.OpenPostgresCatalog(ctx, os.Getenv("RAMJET_JAV_SCHEMA_PG_DSN"))
	require.NoError(t, e)
	require.NoError(t, schemaStore.PrepareSchema(ctx))
	schemaStore.Close()
	require.Error(t, store.PrepareSchema(ctx), "import identity cannot create schema")
	require.Error(t, store.CheckSeal(ctx, "fixture"))
	// Actual startup cannot select the target until a source-bound seal exists.
	for key, value := range map[string]string{
		"db.jav.backend": "postgres", "db.jav.db": "fixture", "db.jav.postgres.host": cfg.ConnConfig.Host, "db.jav.postgres.port": strconv.Itoa(int(cfg.ConnConfig.Port)),
		"db.jav.postgres.database": cfg.ConnConfig.Database, "db.jav.postgres.user": cfg.ConnConfig.User, "db.jav.postgres.password": cfg.ConnConfig.Password, "db.jav.postgres.sslmode": "disable",
	} {
		prior := gconfig.S.Get(key)
		gconfig.S.Set(key, value)
		t.Cleanup(func() { gconfig.S.Set(key, prior) })
	}
	require.Error(t, model.SetupDB(ctx))
	_, target, e := model.VerifyCatalog(ctx, source, store)
	require.ErrorContains(t, e, "parity mismatch")
	require.Zero(t, target.Count)
	// Non-default indexes and malformed array fields are refused rather than
	// changing ordering or old model decoder/error behavior.
	_, e = source.Collection("fulltext").Indexes().CreateOne(ctx, mongo.IndexModel{Keys: bson.D{{Key: "word", Value: 1}}})
	require.NoError(t, e)
	_, e = model.ImportCatalog(ctx, source, store, time.Now().Add(time.Minute))
	require.ErrorContains(t, e, "indexes")
	_, e = source.Collection("fulltext").Indexes().DropOne(ctx, "word_1")
	require.NoError(t, e)
	// Reject wrong key/name/direction, extra and altered index options even
	// when the known unique index name is reused.
	for _, index := range []mongo.IndexModel{
		{Keys: bson.D{{Key: "name", Value: -1}}, Options: options.Index().SetName("name_1").SetUnique(true)},
		{Keys: bson.D{{Key: "wrong", Value: 1}}, Options: options.Index().SetName("name_1").SetUnique(true)},
		{Keys: bson.D{{Key: "name", Value: 1}}, Options: options.Index().SetName("wrong_name").SetUnique(true)},
		{Keys: bson.D{{Key: "name", Value: 1}, {Key: "wrong", Value: 1}}, Options: options.Index().SetName("name_1").SetUnique(true)},
		{Keys: bson.D{{Key: "name", Value: 1}}, Options: options.Index().SetName("name_1").SetUnique(true).SetSparse(true)},
		{Keys: bson.D{{Key: "name", Value: 1}}, Options: options.Index().SetName("name_1").SetUnique(true).SetPartialFilterExpression(bson.D{{Key: "name", Value: bson.D{{Key: "$type", Value: "string"}}}})},
		{Keys: bson.D{{Key: "name", Value: 1}}, Options: options.Index().SetName("name_1").SetUnique(true).SetHidden(true)},
	} {
		indexName, err := source.Collection("actress").Indexes().CreateOne(ctx, index)
		require.NoError(t, err)
		_, err = model.ImportCatalog(ctx, source, store, time.Now().Add(time.Minute))
		require.ErrorContains(t, err, "indexes")
		_, err = source.Collection("actress").Indexes().DropOne(ctx, indexName)
		require.NoError(t, err)
	}
	// Expected secondary plus unrelated extra index is also rejected.
	_, e = source.Collection("actress").Indexes().CreateOne(ctx, mongo.IndexModel{Keys: bson.D{{Key: "name", Value: 1}}, Options: options.Index().SetUnique(true)})
	require.NoError(t, e)
	_, e = source.Collection("actress").Indexes().CreateOne(ctx, mongo.IndexModel{Keys: bson.D{{Key: "wrong", Value: 1}}})
	require.NoError(t, e)
	_, e = model.ImportCatalog(ctx, source, store, time.Now().Add(time.Minute))
	require.ErrorContains(t, e, "indexes")
	_, e = source.Collection("actress").Indexes().DropOne(ctx, "wrong_1")
	require.NoError(t, e)
	_, e = source.Collection("actress").Indexes().DropOne(ctx, "name_1")
	require.NoError(t, e)
	badID := primitive.NewObjectID()
	_, e = source.Collection("fulltext").InsertOne(ctx, bson.D{{Key: "_id", Value: badID}, {Key: "word", Value: bson.A{"wrong"}}})
	require.NoError(t, e)
	_, e = model.ImportCatalog(ctx, source, store, time.Now().Add(time.Minute))
	require.Error(t, e)
	require.Error(t, store.CheckSeal(ctx, "fixture"))
	pg, e := pgxpool.New(ctx, dsn)
	require.NoError(t, e)
	defer pg.Close()
	var n int
	require.NoError(t, pg.QueryRow(ctx, "SELECT count(*) FROM ramjet_jav.catalog_records").Scan(&n))
	require.Zero(t, n, "partial catalog transaction must roll back")
	_, e = source.Collection("fulltext").DeleteOne(ctx, bson.D{{Key: "_id", Value: badID}})
	require.NoError(t, e)
	snap, e := model.ImportCatalog(ctx, source, store, time.Now().Add(time.Minute))
	require.NoError(t, e)
	require.EqualValues(t, 2*len(words)+4, snap.Count)
	retry, e := model.ImportCatalog(ctx, source, store, time.Now().Add(time.Minute))
	require.NoError(t, e)
	require.Equal(t, snap, retry)
	require.Error(t, store.CheckSeal(ctx, "wrong-source"))
	require.NoError(t, model.SetupDB(ctx))
	// Direct PG lookup proves actual data came from target notwithstanding the
	// shared movie-info cache used by the public route.
	got, e := model.FindMovie(ctx, movieIDs[0])
	require.NoError(t, e)
	require.Equal(t, words[0], got.Name)
	require.Equal(t, []primitive.ObjectID{actressID}, got.Actresses)
	person, e := model.FindActress(ctx, actressID)
	require.NoError(t, e)
	require.Equal(t, "synthetic person", person.Name)
	for _, q := range queries {
		rows, e := model.SearchFulltext(ctx, q)
		require.NoError(t, e)
		require.Equal(t, expected[q], rows, "exact query and source limit order: %q", q)
		searchCache.Delete(q)
		status, found := searchCodes(t, q)
		require.Equal(t, statuses[q], status, "HTTP status for %q", q)
		require.Equal(t, codes[q], found, "HTTP result set for %q", q)
	}
	// Selected PostgreSQL outage cannot silently read the still-available Mongo.
	_, e = pg.Exec(ctx, "ALTER TABLE ramjet_jav.catalog_records RENAME TO fixture_unavailable")
	require.NoError(t, e)
	searchCache.Delete("batch")
	status, _ := searchCodes(t, "batch")
	require.NotEqual(t, http.StatusOK, status)
	_, e = pg.Exec(ctx, "ALTER TABLE ramjet_jav.fixture_unavailable RENAME TO catalog_records")
	require.NoError(t, e)
	// Source mutation makes later parity/seal retry fail instead of clobbering target.
	_, e = source.Collection("movies").UpdateOne(ctx, bson.D{{Key: "_id", Value: movieIDs[0]}}, bson.D{{Key: "$set", Value: bson.D{{Key: "name", Value: "changed synthetic"}}}})
	require.NoError(t, e)
	_, e = model.ImportCatalog(ctx, source, store, time.Now().Add(time.Minute))
	require.ErrorContains(t, e, "parity mismatch")
	got, e = model.FindMovie(ctx, movieIDs[0])
	require.NoError(t, e)
	require.Equal(t, words[0], got.Name)
}

// CLI-created indexed snapshot: actual unhinted legacy query order differs
// from reverse insertion order, and runtime PostgreSQL must match that order.
func TestNativeIndexedCatalogReads(t *testing.T) {
	if os.Getenv("RAMJET_JAV_INDEXED_FIXTURE") != "owned-native-synthetic" {
		t.Skip("owned native indexed fixture required")
	}
	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	defer cancel()
	addr := os.Getenv("RAMJET_JAV_MONGO_ADDR")
	host, _, err := net.SplitHostPort(addr)
	require.NoError(t, err)
	require.Equal(t, "127.0.0.1", host)
	dsn := os.Getenv("RAMJET_JAV_RUNTIME_PG_DSN")
	cfg, err := pgxpool.ParseConfig(dsn)
	require.NoError(t, err)
	require.Equal(t, "127.0.0.1", cfg.ConnConfig.Host)
	require.Equal(t, "cli_fixture", cfg.ConnConfig.Database)
	require.Equal(t, "cli_fixture_catalog_runtime", cfg.ConnConfig.User)
	client, err := mongo.Connect(ctx, options.Client().ApplyURI("mongodb://fixture_root:fixture-root-password@"+addr+"/?authSource=admin"))
	require.NoError(t, err)
	defer client.Disconnect(ctx)
	store, err := model.OpenPostgresCatalog(ctx, dsn)
	require.NoError(t, err)
	defer store.Close()
	require.NoError(t, store.CheckSeal(ctx, "cli_fixture"))
	for _, q := range []string{"", "batch", "BATCH-0", "batch-39", "no match"} {
		cur, err := client.Database("cli_fixture").Collection("fulltext").Find(ctx, model.FulltextFilter(q), options.Find().SetLimit(30))
		require.NoError(t, err)
		var expected []model.Fulltext
		require.NoError(t, cur.All(ctx, &expected))
		got, err := store.SearchFulltext(ctx, q)
		require.NoError(t, err)
		require.Equal(t, len(expected), len(got))
		for i, row := range expected {
			require.Equal(t, row, got[i])
		}
		if q == "batch" {
			require.Len(t, got, 30)
			require.Equal(t, "batch-00", got[0].Word)
			require.Equal(t, "batch-29", got[29].Word)
		}
	}
}
