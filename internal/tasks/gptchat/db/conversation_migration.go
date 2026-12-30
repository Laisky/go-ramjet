package db

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"hash"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// ConversationSnapshot is content-free reconciliation evidence. SHA256
// covers ordered, length-framed BSON bytes, preserving types, field order,
// absent/null distinctions and duplicates rather than JSON coercion.
type ConversationSnapshot struct {
	Count  int64
	SHA256 [sha256.Size]byte
}

func finishSnapshot(h hash.Hash, count int64) ConversationSnapshot {
	var digest [sha256.Size]byte
	copy(digest[:], h.Sum(nil))
	return ConversationSnapshot{Count: count, SHA256: digest}
}
func hashDocument(h hash.Hash, raw []byte) {
	var size [8]byte
	binary.BigEndian.PutUint64(size[:], uint64(len(raw)))
	_, _ = h.Write(size[:])
	_, _ = h.Write(raw)
}

// ValidateLegacyConversationMetadata fails closed for extra indexes or
// collection options (e.g. TTL, capped, validator, custom collation). These
// need their own semantics migration rather than silent omission.
func ValidateLegacyConversationMetadata(ctx context.Context, col *mongo.Collection) error {
	cursor, e := col.Database().ListCollections(ctx, bson.D{{Key: "name", Value: col.Name()}})
	if e != nil {
		return errors.New("cannot inspect source conversation metadata")
	}
	defer cursor.Close(ctx)
	if !cursor.Next(ctx) {
		return errors.New("source conversation collection missing")
	}
	opts, ok := cursor.Current.Lookup("options").DocumentOK()
	if !ok || len(opts) != 5 {
		return errors.New("non-default source conversation collection options")
	}
	if cursor.Next(ctx) || cursor.Err() != nil {
		return errors.New("unexpected collection metadata")
	}
	indexes, e := col.Indexes().List(ctx)
	if e != nil {
		return errors.New("cannot inspect source conversation indexes")
	}
	defer indexes.Close(ctx)
	if !indexes.Next(ctx) {
		return errors.New("source conversation ID index missing")
	}
	idx := indexes.Current
	name, ok := idx.Lookup("name").StringValueOK()
	if !ok || name != "_id_" {
		return errors.New("unknown source conversation index")
	}
	key, ok := idx.Lookup("key").DocumentOK()
	if !ok {
		return errors.New("invalid source ID index")
	}
	els, e := key.Elements()
	if e != nil || len(els) != 1 || els[0].Key() != "_id" || !isAscendingID(els[0].Value()) {
		return errors.New("unexpected source ID index")
	}
	fields, e := idx.Elements()
	if e != nil {
		return errors.New("invalid source ID index metadata")
	}
	for _, field := range fields {
		switch field.Key() {
		case "v", "key", "name", "ns":
		default:
			return errors.New("non-default source conversation ID index options")
		}
	}
	if indexes.Next(ctx) || indexes.Err() != nil {
		return errors.New("non-default source conversation indexes; explicit migration required")
	}
	return nil
}

func scanMongo(ctx context.Context, col *mongo.Collection, consume func(bson.Raw) error) (ConversationSnapshot, error) {
	var zero ConversationSnapshot
	cursor, e := col.Find(ctx, bson.D{}, options.Find().SetSort(bson.D{{Key: "_id", Value: 1}}).SetBatchSize(128))
	if e != nil {
		return zero, errors.New("cannot scan Mongo conversations")
	}
	defer cursor.Close(ctx)
	h := sha256.New()
	var count int64
	for cursor.Next(ctx) {
		raw := cursor.Current
		if _, e = rawID(raw); e != nil {
			return zero, e
		}
		hashDocument(h, raw)
		count++
		if consume != nil {
			if e = consume(raw); e != nil {
				return zero, e
			}
		}
	}
	if cursor.Err() != nil {
		return zero, errors.New("Mongo conversation scan interrupted")
	}
	return finishSnapshot(h, count), nil
}

func (s *PostgresConversationStore) Snapshot(ctx context.Context) (ConversationSnapshot, error) {
	var zero ConversationSnapshot
	rows, e := s.pool.Query(ctx, "SELECT object_id,objectid_timestamp,payload_bson,storage_codec,raw_len FROM ramjet_gptchat.conversations ORDER BY object_id")
	if e != nil {
		return zero, errors.New("cannot scan PostgreSQL conversations")
	}
	defer rows.Close()
	h := sha256.New()
	var count int64
	for rows.Next() {
		var storedID, payload []byte
		var stamp time.Time
		var codec int16
		var rawLen *int32
		if e = rows.Scan(&storedID, &stamp, &payload, &codec, &rawLen); e != nil {
			return zero, errors.New("cannot decode PostgreSQL conversation")
		}
		raw, e := s.codec.decode(payload, codec, rawLen)
		if e != nil {
			return zero, e
		}
		id, e := rawID(raw)
		if e != nil || !bytes.Equal(storedID, id[:]) || !stamp.Equal(id.Timestamp()) {
			return zero, errors.New("PostgreSQL conversation key/timestamp mismatch")
		}
		hashDocument(h, raw)
		count++
	}
	if rows.Err() != nil {
		return zero, errors.New("PostgreSQL conversation scan interrupted")
	}
	return finishSnapshot(h, count), nil
}

// ReconcileConversationSnapshots validates metadata and compares two source
// scans around the ordered target scan. It is read-only; a caller-coordinated
// freeze is still required for authoritative standalone snapshot parity.
func ReconcileConversationSnapshots(ctx context.Context, col *mongo.Collection, s *PostgresConversationStore) (source, target ConversationSnapshot, e error) {
	if e = ValidateLegacyConversationMetadata(ctx, col); e != nil {
		return source, target, e
	}
	if source, e = scanMongo(ctx, col, nil); e != nil {
		return source, target, e
	}
	if target, e = s.Snapshot(ctx); e != nil {
		return source, target, e
	}
	again, e := scanMongo(ctx, col, nil)
	if e != nil {
		return source, target, e
	}
	if again != source {
		return source, target, errors.New("Mongo conversation source changed during reconciliation")
	}
	if e = ValidateLegacyConversationMetadata(ctx, col); e != nil {
		return source, target, e
	}
	if source != target {
		return source, target, errors.New("conversation snapshot parity mismatch")
	}
	return source, target, nil
}

// Dedicated session advisory lock serializes backfill and sealing. Never
// return a connection with an unreleased lock to the pool.
func (s *PostgresConversationStore) lockMigration(ctx context.Context) (func(), error) {
	conn, e := s.pool.Acquire(ctx)
	if e != nil {
		return nil, errors.New("cannot acquire conversation migration lock")
	}
	var locked bool
	if e = conn.QueryRow(ctx, "SELECT pg_try_advisory_lock(72618302027001)").Scan(&locked); e != nil {
		cleanup, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = conn.Hijack().Close(cleanup)
		return nil, errors.New("conversation migration lock unavailable")
	}
	if !locked {
		conn.Release()
		return nil, errors.New("conversation migration already in progress or lock unavailable")
	}
	return func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		var released bool
		if e := conn.QueryRow(cleanup, "SELECT pg_advisory_unlock(72618302027001)").Scan(&released); e != nil || !released {
			_ = conn.Hijack().Close(cleanup)
			return
		}
		conn.Release()
	}, nil
}

// BackfillConversations allows a preliminary non-authoritative, additive
// copy while the legacy append-only writer serves traffic. It cannot seal
// authority. Final quiesced reconciliation still detects updates/deletes or
// mismatches from any undiscovered writer; no overwrite or delete is allowed.
func BackfillConversations(ctx context.Context, col *mongo.Collection, s *PostgresConversationStore) (ConversationSnapshot, error) {
	var zero ConversationSnapshot
	release, e := s.lockMigration(ctx)
	if e != nil {
		return zero, e
	}
	defer release()
	if e := ValidateLegacyConversationMetadata(ctx, col); e != nil {
		return zero, e
	}
	var sealed bool
	if e := s.pool.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM ramjet_gptchat.migration_seal WHERE singleton AND schema_version=1)").Scan(&sealed); e != nil || sealed {
		return zero, errors.New("conversation backfill requires unsealed target")
	}
	return scanMongo(ctx, col, func(raw bson.Raw) error { return s.ImportRaw(ctx, raw) })
}

// ImportAndSealConversations requires an independently verified bounded writer
// freeze. It is replay-safe, fails on content conflict, does not drop or alter
// source documents, and never exposes payloads. No serving writes are enabled
// until a complete exact parity comparison commits the seal.
func ImportAndSealConversations(ctx context.Context, col *mongo.Collection, s *PostgresConversationStore, quiescedUntil time.Time) (ConversationSnapshot, error) {
	var zero ConversationSnapshot
	now := time.Now()
	if !quiescedUntil.After(now) || quiescedUntil.Sub(now) > 2*time.Hour {
		return zero, errors.New("valid bounded conversation writer freeze required")
	}
	ctx, cancel := context.WithDeadline(ctx, quiescedUntil)
	defer cancel()
	release, e := s.lockMigration(ctx)
	if e != nil {
		return zero, e
	}
	defer release()
	if e := ValidateLegacyConversationMetadata(ctx, col); e != nil {
		return zero, e
	}
	// Never import again once a valid authority seal exists; verify parity
	// only. A sealed target may already have independent PG-only writes.
	var sealed bool
	if e := s.pool.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM ramjet_gptchat.migration_seal WHERE singleton AND schema_version=1)").Scan(&sealed); e != nil {
		return zero, errors.New("cannot inspect conversation migration seal")
	}
	if !sealed {
		if _, e := scanMongo(ctx, col, func(raw bson.Raw) error { return s.ImportRaw(ctx, raw) }); e != nil {
			return zero, e
		}
	}
	source, _, e := ReconcileConversationSnapshots(ctx, col, s)
	if e != nil {
		return zero, e
	}
	if e = ctx.Err(); e != nil {
		return zero, errors.New("conversation writer freeze expired")
	}
	if !sealed {
		if _, e = s.pool.Exec(ctx, "INSERT INTO ramjet_gptchat.migration_seal(singleton,schema_version,source_db,source_count,source_sha256) VALUES(true,1,$1,$2,$3) ON CONFLICT(singleton) DO NOTHING", col.Database().Name(), source.Count, source.SHA256[:]); e != nil {
			return zero, errors.New("cannot commit conversation migration seal")
		}
	}
	var count int64
	var sourceDB string
	var digest []byte
	if e = s.pool.QueryRow(ctx, "SELECT source_db,source_count,source_sha256 FROM ramjet_gptchat.migration_seal WHERE singleton").Scan(&sourceDB, &count, &digest); e != nil || sourceDB != col.Database().Name() || count != source.Count || !bytes.Equal(digest, source.SHA256[:]) {
		return zero, errors.New("conversation migration seal mismatch")
	}
	return source, nil
}

func isAscendingID(v bson.RawValue) bool {
	if n, ok := v.Int32OK(); ok {
		return n == 1
	}
	if n, ok := v.Int64OK(); ok {
		return n == 1
	}
	return false
}
