package http

import (
	"context"
	"net"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	gconfig "github.com/Laisky/go-config/v2"
	glog "github.com/Laisky/go-utils/v7/log"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/db"
)

// The actual shared report/generated-response writer must never cross-write
// or fall back to Mongo after PostgreSQL authority is selected.
func TestConversationNativeAuthority(t *testing.T) {
	if os.Getenv("RAMJET_CHAT_MIGRATION_FIXTURE") != "owned-native-synthetic" {
		t.Skip("owned disposable native migration fixture required")
	}
	addr := os.Getenv("RAMJET_CHAT_MONGO_ADDR")
	require.NotEmpty(t, addr)
	host, _, e := net.SplitHostPort(addr)
	require.NoError(t, e)
	require.Equal(t, "127.0.0.1", host)
	pgCfg, e := pgxpool.ParseConfig(os.Getenv("RAMJET_CHAT_RUNTIME_PG_DSN"))
	require.NoError(t, e)
	require.Equal(t, "127.0.0.1", pgCfg.ConnConfig.Host)
	require.Equal(t, "fixture", pgCfg.ConnConfig.Database)
	require.Equal(t, "fixture_audit_runtime", pgCfg.ConnConfig.User)
	for key, user := range map[string]string{"RAMJET_CHAT_POSTGRES_DSN": "fixture", "RAMJET_CHAT_SCHEMA_PG_DSN": "fixture_audit_schema", "RAMJET_CHAT_IMPORT_PG_DSN": "fixture_audit_import", "RAMJET_CHAT_HOME_PG_DSN": "fixture_audit_home"} {
		cfg, err := pgxpool.ParseConfig(os.Getenv(key))
		require.NoError(t, err)
		require.Equal(t, pgCfg.ConnConfig.Host, cfg.ConnConfig.Host)
		require.Equal(t, pgCfg.ConnConfig.Port, cfg.ConnConfig.Port)
		require.Equal(t, pgCfg.ConnConfig.Database, cfg.ConnConfig.Database)
		require.Equal(t, user, cfg.ConnConfig.User)
	}
	for key, value := range map[string]string{
		"db.openai.addr": addr, "db.openai.db": "fixture", "db.openai.user": "fixture_app", "db.openai.passwd": "fixture-mongo-password",
		"db.openai.conversation_backend":           "mongo",
		"db.openai.conversation_postgres.host":     pgCfg.ConnConfig.Host,
		"db.openai.conversation_postgres.port":     strconv.Itoa(int(pgCfg.ConnConfig.Port)),
		"db.openai.conversation_postgres.database": pgCfg.ConnConfig.Database,
		"db.openai.conversation_postgres.user":     pgCfg.ConnConfig.User,
		"db.openai.conversation_postgres.password": pgCfg.ConnConfig.Password,
		"db.openai.conversation_postgres.sslmode":  "disable",
	} {
		prior := gconfig.Shared.Get(key)
		gconfig.Shared.Set(key, value)
		t.Cleanup(func() { gconfig.Shared.Set(key, prior) })
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	client, e := mongo.Connect(ctx, options.Client().ApplyURI("mongodb://fixture_app:fixture-mongo-password@"+addr+"/fixture"))
	require.NoError(t, e)
	defer client.Disconnect(ctx)
	col := client.Database("fixture").Collection("conservations")
	req := &FrontendReq{Model: "synthetic", MaxTokens: 1, Messages: []FrontendReqMessage{{Content: FrontendReqMessageContent{StringContent: "synthetic prompt"}}}}
	saveLLMConservation(conservationLogger(), req, "synthetic answer", "")
	count, e := col.CountDocuments(ctx, bson.D{})
	require.NoError(t, e)
	require.EqualValues(t, 1, count)
	gconfig.Shared.Set("db.openai.conversation_backend", "postgres")
	saveLLMConservation(conservationLogger(), req, "synthetic answer after switch", "")
	count, e = col.CountDocuments(ctx, bson.D{})
	require.NoError(t, e)
	require.EqualValues(t, 1, count, "PostgreSQL selection must not write legacy Mongo")
	dsn := os.Getenv("RAMJET_CHAT_POSTGRES_DSN")
	store, e := db.OpenPostgresConversationStore(ctx, os.Getenv("RAMJET_CHAT_IMPORT_PG_DSN"))
	require.NoError(t, e)
	defer store.Close()
	schemaStore, e := db.OpenPostgresConversationStore(ctx, os.Getenv("RAMJET_CHAT_SCHEMA_PG_DSN"))
	require.NoError(t, e)
	require.NoError(t, schemaStore.PrepareSchema(ctx))
	schemaStore.Close()
	require.Error(t, store.PrepareSchema(ctx), "import identity cannot create schema")
	require.Error(t, store.CheckSeal(ctx, "fixture"))
	// PostgreSQL must reject unsealed startup; the legacy source is untouched.
	require.Error(t, db.VerifyConversationBackend(ctx))
	initial, e := store.Snapshot(ctx)
	require.NoError(t, e)
	require.EqualValues(t, 1, initial.Count, "pre-codec raw row must survive schema prepare")
	decimal, e := primitive.ParseDecimal128("12345678901234567890.0123456789")
	require.NoError(t, e)
	fixed := primitive.NewObjectIDFromTimestamp(time.Unix(1000, 0))
	compressedID := primitive.NewObjectIDFromTimestamp(time.Unix(1000, 0))
	seeds := []any{
		bson.D{{Key: "_id", Value: primitive.NilObjectID}, {Key: "prompt", Value: nil}, {Key: "model", Value: ""}, {Key: "legacy_date", Value: primitive.DateTime(-1234567890)}},
		bson.D{{Key: "_id", Value: fixed}, {Key: "model", Value: ""}, {Key: "prompt", Value: bson.A{}}, {Key: "int64", Value: int64(9223372036854775807)}, {Key: "decimal", Value: decimal}},
		bson.D{{Key: "_id", Value: compressedID}, {Key: "legacy", Value: bson.D{{Key: "z", Value: 1}, {Key: "a", Value: nil}}}, {Key: "prompt", Value: bson.A{nil, "", bson.D{{Key: "role", Value: "user"}}}}, {Key: "binary", Value: primitive.Binary{Subtype: 0, Data: []byte{0, 1, 255}}}, {Key: "large_synthetic", Value: strings.Repeat("neutral historical synthetic BSON. ", 240)}},
	}
	_, e = col.InsertMany(ctx, seeds)
	require.NoError(t, e)
	// A competing migration session cannot backfill or seal.
	pg, e := pgxpool.New(ctx, dsn)
	require.NoError(t, e)
	defer pg.Close()
	lock, e := pg.Acquire(ctx)
	require.NoError(t, e)
	_, e = lock.Exec(ctx, "SELECT pg_advisory_lock(72618302027001)")
	require.NoError(t, e)
	_, e = db.BackfillConversations(ctx, col, store)
	require.ErrorContains(t, e, "lock")
	_, e = lock.Exec(ctx, "SELECT pg_advisory_unlock(72618302027001)")
	require.NoError(t, e)
	lock.Release()
	// Extra indexed semantics must not be silently discarded.
	_, e = col.Indexes().CreateOne(ctx, mongo.IndexModel{Keys: bson.D{{Key: "model", Value: 1}}})
	require.NoError(t, e)
	_, e = db.ImportAndSealConversations(ctx, col, store, time.Now().Add(time.Minute))
	require.ErrorContains(t, e, "non-default")
	_, e = col.Indexes().DropOne(ctx, "model_1")
	require.NoError(t, e)
	require.Error(t, store.CheckSeal(ctx, "fixture"))
	// Concurrent replay of one exact BSON record, conflict remains fail-closed.
	var raw bson.Raw
	require.NoError(t, col.FindOne(ctx, bson.D{{Key: "_id", Value: fixed}}).Decode(&raw))
	var wg sync.WaitGroup
	errs := make(chan error, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); errs <- store.ImportRaw(ctx, raw) }()
	}
	wg.Wait()
	close(errs)
	for e := range errs {
		require.NoError(t, e)
	}
	altered, e := bson.Marshal(bson.D{{Key: "_id", Value: fixed}, {Key: "changed", Value: true}})
	require.NoError(t, e)
	require.ErrorContains(t, store.ImportRaw(ctx, altered), "conflict")
	// Exact duplicate replay must also refuse a corrupted typed timestamp.
	_, e = pg.Exec(ctx, "UPDATE ramjet_gptchat.conversations SET objectid_timestamp=objectid_timestamp+interval '1 second' WHERE object_id=$1", fixed[:])
	require.NoError(t, e)
	require.ErrorContains(t, store.ImportRaw(ctx, raw), "conflict")
	_, e = pg.Exec(ctx, "UPDATE ramjet_gptchat.conversations SET objectid_timestamp=$2 WHERE object_id=$1", fixed[:], fixed.Timestamp())
	require.NoError(t, e)
	require.NoError(t, store.ImportRaw(ctx, raw))
	require.Error(t, store.CheckSeal(ctx, "fixture"))
	// Read-only dry run reports mismatch and cannot seal.
	source, target, e := db.ReconcileConversationSnapshots(ctx, col, store)
	require.ErrorContains(t, e, "parity mismatch")
	require.EqualValues(t, 4, source.Count)
	require.EqualValues(t, 2, target.Count)
	require.Error(t, store.CheckSeal(ctx, "fixture"))
	// A preliminary backfill is non-authoritative and leaves the seal absent.
	backfill, e := db.BackfillConversations(ctx, col, store)
	require.NoError(t, e)
	require.EqualValues(t, 4, backfill.Count)
	require.Error(t, store.CheckSeal(ctx, "fixture"))
	// An additional writer inserts while legacy authority is still active.
	_, e = col.InsertOne(ctx, bson.D{{Key: "_id", Value: primitive.NewObjectID()}, {Key: "new_during_backfill", Value: true}})
	require.NoError(t, e)
	// Import while independently quiesced, then retry idempotently.
	snap, e := db.ImportAndSealConversations(ctx, col, store, time.Now().Add(time.Minute))
	require.NoError(t, e)
	require.EqualValues(t, 5, snap.Count)
	replay, e := db.ImportAndSealConversations(ctx, col, store, time.Now().Add(time.Minute))
	require.NoError(t, e)
	require.Equal(t, snap, replay)
	require.Error(t, store.CheckSeal(ctx, "wrong-source"))
	// A stale column-level runtime grant must block selected startup rather
	// than accepting requests and failing all asynchronous compressed writes.
	_, e = pg.Exec(ctx, "REVOKE INSERT(storage_codec,raw_len) ON ramjet_gptchat.conversations FROM fixture_audit_runtime")
	require.NoError(t, e)
	require.ErrorContains(t, db.VerifyConversationBackend(ctx), "codec grants missing")
	_, e = pg.Exec(ctx, "GRANT INSERT(storage_codec,raw_len) ON ramjet_gptchat.conversations TO fixture_audit_runtime")
	require.NoError(t, e)
	require.NoError(t, db.VerifyConversationBackend(ctx))
	_, e = db.BackfillConversations(ctx, col, store)
	require.ErrorContains(t, e, "unsealed")
	// Verify exact bytes on the historical record, not typed coercion.
	var migrated []byte
	var codec int16
	var rawLen *int32
	require.NoError(t, pg.QueryRow(ctx, "SELECT payload_bson,storage_codec,raw_len FROM ramjet_gptchat.conversations WHERE object_id=$1", fixed[:]).Scan(&migrated, &codec, &rawLen))
	decoded, e := store.DecodePayload(migrated, codec, rawLen)
	require.NoError(t, e)
	require.Equal(t, raw, decoded)
	// An already populated pre-codec raw row keeps its original bytes and
	// NULL length (no rewrite). A larger source row is actually compressed.
	var legacyRaw bson.Raw
	require.NoError(t, col.FindOne(ctx, bson.D{{Key: "_id", Value: primitive.NilObjectID}}).Decode(&legacyRaw))
	oldID := primitive.NilObjectID
	require.NoError(t, pg.QueryRow(ctx, "SELECT payload_bson,storage_codec,raw_len FROM ramjet_gptchat.conversations WHERE object_id=$1", oldID[:]).Scan(&migrated, &codec, &rawLen))
	require.Zero(t, codec)
	require.Nil(t, rawLen)
	require.Equal(t, []byte(legacyRaw), migrated)
	var compressedRaw bson.Raw
	require.NoError(t, col.FindOne(ctx, bson.D{{Key: "_id", Value: compressedID}}).Decode(&compressedRaw))
	require.NoError(t, pg.QueryRow(ctx, "SELECT payload_bson,storage_codec,raw_len FROM ramjet_gptchat.conversations WHERE object_id=$1", compressedID[:]).Scan(&migrated, &codec, &rawLen))
	require.EqualValues(t, 1, codec)
	require.NotNil(t, rawLen)
	require.EqualValues(t, len(compressedRaw), *rawLen)
	require.Less(t, len(migrated), len(compressedRaw))
	decoded, e = store.DecodePayload(migrated, codec, rawLen)
	require.NoError(t, e)
	require.Equal(t, compressedRaw, decoded)
	// Wrong metadata and corrupt encoded payload are rejected by actual
	// ordered reconciliation, not hashed as if they were original BSON.
	_, e = pg.Exec(ctx, "UPDATE ramjet_gptchat.conversations SET raw_len=raw_len+1 WHERE object_id=$1", compressedID[:])
	require.NoError(t, e)
	_, e = store.Snapshot(ctx)
	require.Error(t, e)
	_, e = pg.Exec(ctx, "UPDATE ramjet_gptchat.conversations SET raw_len=$2,payload_bson=decode('0102030405','hex') WHERE object_id=$1", compressedID[:], *rawLen)
	require.NoError(t, e)
	_, e = store.Snapshot(ctx)
	require.Error(t, e)
	_, e = pg.Exec(ctx, "UPDATE ramjet_gptchat.conversations SET payload_bson=$2 WHERE object_id=$1", compressedID[:], migrated)
	require.NoError(t, e)
	restored, e := store.Snapshot(ctx)
	require.NoError(t, e)
	require.Equal(t, snap, restored)
	// Existing report endpoint uses detached audit writer and returns normally.
	persisted := make(chan struct{}, 1)
	priorPersist := persistConservation
	t.Cleanup(func() { persistConservation = priorPersist })
	persistConservation = func(logger glog.Logger, req *FrontendReq, response, reasoning string) {
		saveLLMConservation(logger, req, response, reasoning)
		persisted <- struct{}{}
	}
	router := gin.New()
	router.POST("/report", SaveLlmConservationHandler)
	frozen, e := conservationDrain.Pause(time.Now().Add(time.Minute))
	require.NoError(t, e)
	t.Cleanup(func() { _, _ = conservationDrain.Resume(frozen.Lease) })
	pausedRequest := httptest.NewRequest("POST", "/report", strings.NewReader("{}"))
	pausedRecord := httptest.NewRecorder()
	router.ServeHTTP(pausedRecord, pausedRequest)
	require.Equal(t, 503, pausedRecord.Code)
	require.Equal(t, 0, conservationDrain.Status().ActiveWrites)
	beforeResume, e := store.Snapshot(ctx)
	require.NoError(t, e)
	require.Equal(t, snap, beforeResume)
	_, e = conservationDrain.Resume(frozen.Lease)
	require.NoError(t, e)
	reqHTTP := httptest.NewRequest("POST", "/report", strings.NewReader(`{"model":"synthetic","max_tokens":1,"messages":[{"role":"user","content":"synthetic prompt"}],"response":"`+strings.Repeat("synthetic repeated report. ", 240)+`","reasoning":""}`))
	reqHTTP.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, reqHTTP)
	require.Equal(t, 200, rec.Code)
	select {
	case <-persisted:
	case <-ctx.Done():
		t.Fatal("report write did not finish")
	}
	var compressedCount int
	require.NoError(t, pg.QueryRow(ctx, "SELECT count(*) FROM ramjet_gptchat.conversations WHERE storage_codec=1").Scan(&compressedCount))
	require.GreaterOrEqual(t, compressedCount, 2, "actual runtime report must use Zstd")
	// Generated response writer is the same shared app function.
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			saveLLMConservation(conservationLogger(), req, "synthetic generated", "synthetic reasoning")
		}()
	}
	wg.Wait()
	// Empty/nil requests remain skipped.
	saveLLMConservation(conservationLogger(), nil, "", "")
	saveLLMConservation(conservationLogger(), &FrontendReq{}, "", "")
	final, e := store.Snapshot(ctx)
	require.NoError(t, e)
	require.EqualValues(t, 14, final.Count)
	count, e = col.CountDocuments(ctx, bson.D{})
	require.NoError(t, e)
	require.EqualValues(t, 5, count)
	// No hidden cross-write/fallback when the selected PG backend fails.
	require.NoError(t, func() error {
		_, e := pg.Exec(ctx, "ALTER TABLE ramjet_gptchat.conversations RENAME TO fixture_unavailable")
		return e
	}())
	logger, entries := embeddingTestLogger(t)
	failedBefore := conservationDrain.Status().FailedWrites
	saveLLMConservation(logger, req, "synthetic fail", "")
	require.Equal(t, failedBefore+1, conservationDrain.Status().FailedWrites)
	require.Equal(t, 1, entries.FilterMessage("insert conservation").Len())
	// Caller-reported endpoint retains historical fail-open HTTP behavior
	// while its detached failure is still visible in the audit logger.
	failReq := httptest.NewRequest("POST", "/report", strings.NewReader(`{"model":"synthetic","max_tokens":1,"messages":[{"role":"user","content":"synthetic"}],"response":"synthetic failure report"}`))
	failReq.Header.Set("Content-Type", "application/json")
	failRec := httptest.NewRecorder()
	persistConservation = func(_ glog.Logger, req *FrontendReq, response, reasoning string) {
		saveLLMConservation(logger, req, response, reasoning)
		persisted <- struct{}{}
	}
	router.ServeHTTP(failRec, failReq)
	require.Equal(t, 200, failRec.Code)
	select {
	case <-persisted:
	case <-ctx.Done():
		t.Fatal("failed report audit did not finish")
	}
	require.Equal(t, 2, entries.FilterMessage("insert conservation").Len())

	count, e = col.CountDocuments(ctx, bson.D{})
	require.NoError(t, e)
	require.EqualValues(t, 5, count)
	_, e = pg.Exec(ctx, "ALTER TABLE ramjet_gptchat.fixture_unavailable RENAME TO conversations")
	require.NoError(t, e)
	// Sealed target now contains PG-only writes: import must fail, not overwrite
	// or silently reconcile back into legacy source.
	_, e = db.ImportAndSealConversations(ctx, col, store, time.Now().Add(time.Minute))
	require.ErrorContains(t, e, "parity mismatch")
	after, e := store.Snapshot(ctx)
	require.NoError(t, e)
	require.Equal(t, final, after)
	// Runtime config reload cannot silently change the pinned authority.
	gconfig.Shared.Set("db.openai.conversation_backend", "mongo")
	require.ErrorContains(t, db.VerifyConversationBackend(ctx), "requires restart")
	saveLLMConservation(conservationLogger(), req, "synthetic after config reload", "")
	pinned, e := store.Snapshot(ctx)
	require.NoError(t, e)
	require.EqualValues(t, 15, pinned.Count)
	count, e = col.CountDocuments(ctx, bson.D{})
	require.NoError(t, e)
	require.EqualValues(t, 5, count)

	// Serving writes preserve ordinary explicit-ID duplicate rejection, unlike
	// the migration replay path. Confirm payload BSON shape and omission.
	explicit := &db.OpenaiConservation{ID: primitive.NewObjectID(), Model: "synthetic explicit", MaxTokens: 7, Prompt: []db.OpenaiMessage{{Role: "user", Content: "synthetic"}}, Completion: strings.Repeat("synthetic home response. ", 240)}
	homeStore, e := db.OpenPostgresConversationStore(ctx, os.Getenv("RAMJET_CHAT_HOME_PG_DSN"))
	require.NoError(t, e)
	defer homeStore.Close()
	require.NoError(t, homeStore.CheckSeal(ctx, "fixture"))
	_, e = homeStore.Insert(ctx, explicit)
	require.NoError(t, e)
	_, e = homeStore.Insert(ctx, explicit)
	require.Error(t, e)
	var payload []byte
	require.NoError(t, pg.QueryRow(ctx, "SELECT payload_bson,storage_codec,raw_len FROM ramjet_gptchat.conversations WHERE object_id=$1", explicit.ID[:]).Scan(&payload, &codec, &rawLen))
	require.EqualValues(t, 1, codec)
	decoded, e = store.DecodePayload(payload, codec, rawLen)
	require.NoError(t, e)
	payload = decoded
	require.Equal(t, "synthetic explicit", bson.Raw(payload).Lookup("model").StringValue())
	require.EqualValues(t, 7, bson.Raw(payload).Lookup("max_tokens").AsInt64())
	require.Error(t, func() error { _, e := bson.Raw(payload).LookupErr("reasoning"); return e }())
	var prompt []db.OpenaiMessage
	require.NoError(t, bson.Raw(payload).Lookup("prompt").Unmarshal(&prompt))
	require.Equal(t, explicit.Prompt, prompt)

	// Test-only reverse copy to an isolated collection using the actual
	// restricted import identity and codec decoder, never mutate legacy source.
	recovery := client.Database("fixture").Collection("recovery_fixture")
	recoveryPG, e := pgxpool.New(ctx, os.Getenv("RAMJET_CHAT_IMPORT_PG_DSN"))
	require.NoError(t, e)
	defer recoveryPG.Close()
	copyBack := func() {
		rows, e := recoveryPG.Query(ctx, "SELECT object_id,payload_bson,storage_codec,raw_len FROM ramjet_gptchat.conversations ORDER BY object_id")
		require.NoError(t, e)
		defer rows.Close()
		for rows.Next() {
			var idBytes, stored []byte
			var k int16
			var n *int32
			require.NoError(t, rows.Scan(&idBytes, &stored, &k, &n))
			original, e := store.DecodePayload(stored, k, n)
			require.NoError(t, e)
			id := original.Lookup("_id").ObjectID()
			require.Equal(t, id[:], idBytes)
			_, e = recovery.InsertOne(ctx, original)
			if mongo.IsDuplicateKeyError(e) {
				var prior bson.Raw
				require.NoError(t, recovery.FindOne(ctx, bson.D{{Key: "_id", Value: id}}).Decode(&prior))
				require.Equal(t, original, prior)
			} else {
				require.NoError(t, e)
			}
		}
		require.NoError(t, rows.Err())
	}
	copyBack()
	copyBack()
	recovered, selected, e := db.ReconcileConversationSnapshots(ctx, recovery, store)
	require.NoError(t, e)
	require.Equal(t, recovered, selected)
	require.EqualValues(t, 16, recovered.Count)
	t.Logf("synthetic mixed-codec isolated recovery count=%d SHA256=%x", recovered.Count, recovered.SHA256)
	count, e = col.CountDocuments(ctx, bson.D{})
	require.NoError(t, e)
	require.EqualValues(t, 5, count)
}
