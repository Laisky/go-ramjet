package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/db"
)

// This disposable proof is intentionally fixture-only, not a production operator command.
func requireFixtureURI(s, scheme, path string) error {
	u, e := url.Parse(s)
	if e != nil || u.Scheme != scheme || u.Path != path || u.User == nil || net.ParseIP(u.Hostname()) == nil || !net.ParseIP(u.Hostname()).IsLoopback() || u.Port() == "" {
		return errors.New("owned loopback fixture URI required")
	}
	return nil
}
func equalInsert(ctx context.Context, c *mongo.Collection, raw bson.Raw) error {
	id, ok := raw.Lookup("_id").ObjectIDOK()
	if !ok || raw.Validate() != nil {
		return errors.New("invalid synthetic BSON")
	}
	if _, e := c.InsertOne(ctx, raw); e != nil {
		if !mongo.IsDuplicateKeyError(e) {
			return errors.New("synthetic insert failed")
		}
		var old bson.Raw
		if e = c.FindOne(ctx, bson.D{{Key: "_id", Value: id}}).Decode(&old); e != nil || !bytes.Equal(old, raw) {
			return errors.New("reverse copy content conflict")
		}
	}
	return nil
}
func copyLegacy(ctx context.Context, src, dst *mongo.Collection) error {
	cur, e := src.Find(ctx, bson.D{}, options.Find().SetSort(bson.D{{Key: "_id", Value: 1}}))
	if e != nil {
		return e
	}
	defer cur.Close(ctx)
	for cur.Next(ctx) {
		if e = equalInsert(ctx, dst, cur.Current); e != nil {
			return e
		}
	}
	return cur.Err()
}
func reverse(ctx context.Context, p *pgxpool.Pool, codecStore *db.PostgresConversationStore, dst *mongo.Collection) error {
	rows, e := p.Query(ctx, "SELECT object_id,objectid_timestamp,payload_bson,storage_codec,raw_len FROM ramjet_gptchat.conversations ORDER BY object_id")
	if e != nil {
		return e
	}
	defer rows.Close()
	for rows.Next() {
		var key, raw []byte
		var stamp time.Time
		var codec int16
		var rawLen *int32
		if e = rows.Scan(&key, &stamp, &raw, &codec, &rawLen); e != nil {
			return e
		}
		// For actual compressed rows the previous direct BSON decode is invalid.
		if codec == 1 && bson.Raw(raw).Validate() == nil {
			return errors.New("compressed row unexpectedly valid raw BSON")
		}
		b, e := codecStore.DecodePayload(raw, codec, rawLen)
		if e != nil {
			return e
		}
		id, ok := b.Lookup("_id").ObjectIDOK()
		if !ok || b.Validate() != nil || !bytes.Equal(key, id[:]) || !stamp.Equal(id.Timestamp()) {
			return errors.New("reverse source projection mismatch")
		}
		if e = equalInsert(ctx, dst, b); e != nil {
			return e
		}
	}
	return rows.Err()
}
func run(ctx context.Context) error {
	if os.Getenv("OWNED_SYNTHETIC_COEXISTENCE") != "yes" {
		return errors.New("fixture marker required")
	}
	imp, runtime, uri := os.Getenv("AUDIT_FIXTURE_IMPORT_DSN"), os.Getenv("AUDIT_FIXTURE_RUNTIME_DSN"), os.Getenv("SYNTHETIC_MONGO_URI")
	for _, s := range []string{imp, runtime} {
		if e := requireFixtureURI(s, "postgres", "/fixture"); e != nil {
			return e
		}
	}
	if e := requireFixtureURI(uri, "mongodb", "/"); e != nil {
		return e
	}
	cli, e := mongo.Connect(ctx, options.Client().ApplyURI(uri))
	if e != nil {
		return e
	}
	defer cli.Disconnect(context.Background())
	admin, e := db.OpenPostgresConversationStore(ctx, imp)
	if e != nil {
		return e
	}
	defer admin.Close()
	app, e := db.OpenPostgresConversationStore(ctx, runtime)
	if e != nil {
		return e
	}
	defer app.Close()
	if e = app.CheckSeal(ctx, "fixture"); e != nil {
		return e
	}
	src := cli.Database("fixture").Collection("conservations")
	target := cli.Database("reverse_fixture").Collection("conservations")
	conflict := cli.Database("conflict_fixture").Collection("conservations")
	before, pgbefore, e := db.ReconcileConversationSnapshots(ctx, src, admin)
	if e != nil || before != pgbefore || before.Count != 2 {
		return errors.New("initial parity failed")
	}
	if e = copyLegacy(ctx, src, target); e != nil {
		return e
	}
	id, e := app.Insert(ctx, &db.OpenaiConservation{ID: primitive.NewObjectID(), Model: "synthetic-postgres-only", Completion: strings.Repeat("neutral fixture ", 320)})
	if e != nil || id.IsZero() {
		return errors.New("selected PG runtime append failed")
	}
	old, after, e := db.ReconcileConversationSnapshots(ctx, src, admin)
	if e == nil || old != before || after.Count != 3 || after == before {
		return errors.New("stale Mongo rollback was not detected")
	}
	pool, e := pgxpool.New(ctx, imp)
	if e != nil {
		return e
	}
	defer pool.Close()
	var rawCount, compressedCount int
	if e = pool.QueryRow(ctx, "SELECT count(*) FILTER (WHERE storage_codec=0), count(*) FILTER (WHERE storage_codec=1) FROM ramjet_gptchat.conversations").Scan(&rawCount, &compressedCount); e != nil || rawCount != 1 || compressedCount != 2 {
		return errors.New("expected mixed raw and compressed rows, including the runtime append")
	}
	fmt.Printf("raw rows=%d compressed rows=%d; direct old raw decode rejected for compressed rows\n", rawCount, compressedCount)
	if _, e = conflict.InsertOne(ctx, bson.D{{Key: "_id", Value: id}, {Key: "model", Value: "synthetic-conflict"}}); e != nil {
		return e
	}
	if e = reverse(ctx, pool, admin, conflict); e == nil || e.Error() != "reverse copy content conflict" {
		return errors.New("conflicting reverse target not rejected")
	}
	var conflictDoc bson.Raw
	if e = conflict.FindOne(ctx, bson.D{{Key: "_id", Value: id}}).Decode(&conflictDoc); e != nil || conflictDoc.Lookup("model").StringValue() != "synthetic-conflict" {
		return errors.New("conflict overwritten")
	}
	if e = reverse(ctx, pool, admin, target); e != nil {
		return e
	}
	if e = reverse(ctx, pool, admin, target); e != nil {
		return errors.New("idempotent reverse replay failed")
	}
	reversed, pgafter, e := db.ReconcileConversationSnapshots(ctx, target, admin)
	if e != nil || reversed != pgafter || pgafter != after {
		return errors.New("reverse copy reconciliation failed")
	}
	old2, _, e := db.ReconcileConversationSnapshots(ctx, src, admin)
	if e == nil || old2 != before {
		return errors.New("original Mongo source changed")
	}
	fmt.Printf("initial source=%d hash=%x\npost-PG append=%d hash=%x\nreverse isolated=%d hash=%x\noriginal stale source unchanged=%d hash=%x\nconflict refused and preserved; idempotent reverse proof passed\n", before.Count, before.SHA256, after.Count, after.SHA256, reversed.Count, reversed.SHA256, old2.Count, old2.SHA256)
	return nil
}
func main() {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	if e := run(ctx); e != nil {
		fmt.Fprintln(os.Stderr, e)
		os.Exit(1)
	}
}
