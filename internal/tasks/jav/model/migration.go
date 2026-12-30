package model

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"hash"
	"time"

	"github.com/jackc/pgx/v5"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

var catalogCollections = []string{"actress", "fulltext", "movies"}

type CatalogSnapshot struct {
	Count  int64
	SHA256 [sha256.Size]byte
}
type catalogHasher struct {
	h     hash.Hash
	count int64
}

func newCatalogHasher() *catalogHasher { return &catalogHasher{h: sha256.New()} }
func (h *catalogHasher) append(collection string, ordinal int64, raw []byte) {
	var b [8]byte
	for _, p := range [][]byte{[]byte(collection), raw} {
		binary.BigEndian.PutUint64(b[:], uint64(len(p)))
		_, _ = h.h.Write(b[:])
		_, _ = h.h.Write(p)
	}
	binary.BigEndian.PutUint64(b[:], uint64(ordinal))
	_, _ = h.h.Write(b[:])
	h.count++
}
func (h *catalogHasher) snapshot() CatalogSnapshot {
	var digest [sha256.Size]byte
	copy(digest[:], h.h.Sum(nil))
	return CatalogSnapshot{Count: h.count, SHA256: digest}
}

func ascendingID(v bson.RawValue) bool {
	if n, ok := v.Int32OK(); ok {
		return n == 1
	}
	if n, ok := v.Int64OK(); ok {
		return n == 1
	}
	return false
}

// The old endpoint does not specify ordering. Qualify the observed source
// plan for the pinned engine and known index profile; never conflate forward
// collection order with the forward unique word index's order.
func validateCatalogSource(ctx context.Context, db *mongo.Database) (indexed bool, err error) {
	var version struct {
		Version string `bson:"version"`
	}
	if e := db.RunCommand(ctx, bson.D{{Key: "buildInfo", Value: 1}}).Decode(&version); e != nil || version.Version != catalogMongoVersion {
		return false, errors.New("catalog source version requires fold qualification")
	}
	for _, name := range catalogCollections {
		hasIndex, e := validateCatalogCollection(ctx, db.Collection(name))
		if e != nil {
			return false, e
		}
		if name == "fulltext" {
			indexed = hasIndex
		}
	}
	for _, q := range []string{"", "synthetic literal .*[a]", "K", "a", "batch"} {
		var explain bson.Raw
		cmd := bson.D{{Key: "explain", Value: bson.D{{Key: "find", Value: "fulltext"}, {Key: "filter", Value: FulltextFilter(q)}, {Key: "limit", Value: 30}}}, {Key: "verbosity", Value: "queryPlanner"}}
		if e := db.RunCommand(ctx, cmd).Decode(&explain); e != nil {
			return false, errors.New("cannot qualify catalog search order")
		}
		plan, ok := explain.Lookup("queryPlanner", "winningPlan").DocumentOK()
		if !ok || !forwardScan(plan, indexed) {
			return false, errors.New("catalog search plan is not qualified forward scan for index profile")
		}
	}
	return indexed, nil
}

func exactAscendingKey(key bson.Raw, name string) bool {
	fields, e := key.Elements()
	return e == nil && len(fields) == 1 && fields[0].Key() == name && ascendingID(fields[0].Value())
}

func exactBool(raw bson.Raw, key string, want bool) bool {
	v, ok := raw.Lookup(key).BooleanOK()
	return ok && v == want
}

func forwardScan(plan bson.Raw, indexed bool) bool {
	if queryPlan, ok := plan.Lookup("queryPlan").DocumentOK(); ok {
		return forwardScan(queryPlan, indexed)
	}
	stage, ok := plan.Lookup("stage").StringValueOK()
	if !ok {
		return false
	}
	switch stage {
	case "COLLSCAN":
		dir, ok := plan.Lookup("direction").StringValueOK()
		return !indexed && ok && dir == "forward"
	case "IXSCAN":
		name, _ := plan.Lookup("indexName").StringValueOK()
		dir, _ := plan.Lookup("direction").StringValueOK()
		key, ok := plan.Lookup("keyPattern").DocumentOK()
		return indexed && name == "word_1" && dir == "forward" && ok && exactAscendingKey(key, "word") &&
			exactBool(plan, "isMultiKey", false) && exactBool(plan, "isUnique", true) &&
			exactBool(plan, "isSparse", false) && exactBool(plan, "isPartial", false)
	case "FETCH":
		if !indexed {
			return false
		}
		fallthrough
	case "LIMIT":
		child, ok := plan.Lookup("inputStage").DocumentOK()
		return ok && forwardScan(child, indexed)
	default:
		return false
	}
}

// Only the historical _id-only profile or the known unique, single ascending
// natural-key index is accepted. Unknown-index options (including collation,
// sparse/partial/hidden/TTL) fail closed, even if a plan happens to match.
func validateCatalogCollection(ctx context.Context, col *mongo.Collection) (bool, error) {
	cur, e := col.Database().ListCollections(ctx, bson.D{{Key: "name", Value: col.Name()}})
	if e != nil {
		return false, errors.New("cannot inspect catalog source collection")
	}
	defer cur.Close(ctx)
	if !cur.Next(ctx) {
		return false, errors.New("catalog source collection missing")
	}
	opts, ok := cur.Current.Lookup("options").DocumentOK()
	if !ok || len(opts) != 5 {
		return false, errors.New("non-default catalog source collection options")
	}
	if cur.Next(ctx) || cur.Err() != nil {
		return false, errors.New("unexpected catalog source collection metadata")
	}
	indexes, e := col.Indexes().List(ctx)
	if e != nil {
		return false, errors.New("cannot inspect catalog source indexes")
	}
	defer indexes.Close(ctx)
	naturalKey := "name"
	if col.Name() == "fulltext" {
		naturalKey = "word"
	}
	var idSeen, secondarySeen bool
	for indexes.Next(ctx) {
		idx := indexes.Current
		name, _ := idx.Lookup("name").StringValueOK()
		key, ok := idx.Lookup("key").DocumentOK()
		if !ok {
			return false, errors.New("invalid catalog source indexes")
		}
		switch name {
		case "_id_":
			if idSeen || !exactAscendingKey(key, "_id") {
				return false, errors.New("invalid catalog ID index")
			}
			idSeen = true
		case naturalKey + "_1":
			if secondarySeen || !exactAscendingKey(key, naturalKey) || !exactBool(idx, "unique", true) {
				return false, errors.New("non-default catalog source indexes")
			}
			secondarySeen = true
		default:
			return false, errors.New("non-default catalog source indexes")
		}
		fields, e := idx.Elements()
		if e != nil {
			return false, errors.New("invalid catalog index metadata")
		}
		for _, field := range fields {
			switch field.Key() {
			case "v", "key", "name", "ns":
			case "unique":
				if name == "_id_" {
					return false, errors.New("non-default catalog ID index options")
				}
			default:
				return false, errors.New("non-default catalog source indexes")
			}
		}
	}
	if indexes.Err() != nil || !idSeen {
		return false, errors.New("catalog source ID index missing or unreadable")
	}
	return secondarySeen, nil
}

type catalogReader interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

func readTargetSnapshot(ctx context.Context, reader catalogReader) (CatalogSnapshot, error) {
	var zero CatalogSnapshot
	rows, e := reader.Query(ctx, "SELECT collection,object_id,ordinal,payload_bson,folded_word FROM ramjet_jav.catalog_records ORDER BY collection COLLATE \"C\",ordinal")
	if e != nil {
		return zero, errors.New("cannot scan PostgreSQL catalog")
	}
	defer rows.Close()
	h := newCatalogHasher()
	last := ""
	var next int64
	for rows.Next() {
		var name string
		var ordinal int64
		var id, raw, folded []byte
		if e = rows.Scan(&name, &id, &ordinal, &raw, &folded); e != nil {
			return zero, errors.New("cannot decode PostgreSQL catalog record")
		}
		if name != last {
			next = 1
			last = name
		}
		expected, word, e := projection(name, raw)
		if e != nil || ordinal != next || !bytes.Equal(id, expected[:]) || !bytes.Equal(word, folded) || (word == nil) != (folded == nil) {
			return zero, errors.New("catalog PostgreSQL projection/ordinal mismatch")
		}
		h.append(name, ordinal, raw)
		next++
	}
	if rows.Err() != nil {
		return zero, errors.New("PostgreSQL catalog scan interrupted")
	}
	return h.snapshot(), nil
}

// Native COPY streams the frozen source inside a single target transaction.
// With no transaction it scans read-only, using identical qualified source order and
// projection validation. Source data is never written, no local dump files.
func readSourceSnapshot(ctx context.Context, db *mongo.Database, tx pgx.Tx, indexed bool) (CatalogSnapshot, error) {
	var zero CatalogSnapshot
	h := newCatalogHasher()
	for _, name := range catalogCollections {
		find := options.Find().SetSort(bson.D{{Key: "$natural", Value: 1}}).SetBatchSize(128)
		if indexed && name == "fulltext" {
			find.SetSort(bson.D{{Key: "word", Value: 1}}).SetHint("word_1")
		}
		cur, e := db.Collection(name).Find(ctx, bson.D{}, find)
		if e != nil {
			return zero, errors.New("cannot scan source catalog")
		}
		var ordinal int64
		next := func() ([]any, error) {
			if !cur.Next(ctx) {
				if cur.Err() != nil {
					return nil, errors.New("catalog source cursor interrupted")
				}
				return nil, nil
			}
			raw := cur.Current
			id, word, e := projection(name, raw)
			if e != nil {
				return nil, e
			}
			ordinal++
			h.append(name, ordinal, raw)
			return []any{name, append([]byte(nil), id[:]...), ordinal, append([]byte(nil), raw...), word}, nil
		}
		if tx != nil {
			var n int64
			n, e = tx.CopyFrom(ctx, pgx.Identifier{"ramjet_jav", "catalog_records"}, []string{"collection", "object_id", "ordinal", "payload_bson", "folded_word"}, pgx.CopyFromFunc(next))
			if e != nil || n != ordinal {
				_ = cur.Close(ctx)
				return zero, errors.New("catalog copy failed or count mismatch")
			}
		} else {
			for {
				var row []any
				row, e = next()
				if e != nil || row == nil {
					break
				}
			}
			if e != nil {
				_ = cur.Close(ctx)
				return zero, e
			}
		}
		if e = cur.Close(ctx); e != nil {
			return zero, errors.New("cannot close catalog source cursor")
		}
	}
	return h.snapshot(), nil
}

// VerifyCatalog is read-only; requires stable snapshot from two source scans
// around the target scan. An operator must still freeze/retire all writers.
func VerifyCatalog(ctx context.Context, db *mongo.Database, s *PostgresCatalog) (source, target CatalogSnapshot, e error) {
	indexed, err := validateCatalogSource(ctx, db)
	if err != nil {
		return source, target, err
	}
	if source, e = readSourceSnapshot(ctx, db, nil, indexed); e != nil {
		return source, target, e
	}
	if target, e = readTargetSnapshot(ctx, s.pool); e != nil {
		return source, target, e
	}
	again, e := readSourceSnapshot(ctx, db, nil, indexed)
	if e != nil {
		return source, target, e
	}
	if again != source || source != target {
		return source, target, errors.New("catalog snapshot parity mismatch")
	}
	if againIndexed, err := validateCatalogSource(ctx, db); err != nil || againIndexed != indexed {
		return source, target, errors.New("catalog source index/order profile changed")
	}
	return source, target, nil
}

// ImportCatalog atomically commits all three collections and a version/source
// bound seal, or rolls back completely. Retry of a sealed target verifies
// parity only; never truncates/overwrites previous content. Readers remain on
// Mongo until an independently approved explicit restart.
func ImportCatalog(ctx context.Context, db *mongo.Database, s *PostgresCatalog, freezeUntil time.Time) (CatalogSnapshot, error) {
	var zero CatalogSnapshot
	now := time.Now()
	if !freezeUntil.After(now) || freezeUntil.Sub(now) > 2*time.Hour {
		return zero, errors.New("bounded catalog writer freeze required")
	}
	ctx, cancel := context.WithDeadline(ctx, freezeUntil)
	defer cancel()
	indexed, e := validateCatalogSource(ctx, db)
	if e != nil {
		return zero, e
	}
	tx, e := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.Serializable})
	if e != nil {
		return zero, errors.New("cannot start catalog snapshot transaction")
	}
	defer func() { _ = tx.Rollback(context.Background()) }()
	var locked bool
	if e = tx.QueryRow(ctx, "SELECT pg_try_advisory_xact_lock(72618302027002)").Scan(&locked); e != nil || !locked {
		return zero, errors.New("catalog import already running")
	}
	var sealed bool
	if e = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM ramjet_jav.snapshot_seal)").Scan(&sealed); e != nil {
		return zero, errors.New("cannot inspect catalog seal")
	}
	var source CatalogSnapshot
	if !sealed {
		var empty bool
		if e = tx.QueryRow(ctx, "SELECT NOT EXISTS(SELECT 1 FROM ramjet_jav.catalog_records)").Scan(&empty); e != nil || !empty {
			return zero, errors.New("unsealed catalog target must be empty")
		}
		if source, e = readSourceSnapshot(ctx, db, tx, indexed); e != nil {
			return zero, e
		}
	} else if source, e = readSourceSnapshot(ctx, db, nil, indexed); e != nil {
		return zero, e
	}
	target, e := readTargetSnapshot(ctx, tx)
	if e != nil {
		return zero, e
	}
	again, e := readSourceSnapshot(ctx, db, nil, indexed)
	if e != nil || again != source || target != source {
		return zero, errors.New("catalog snapshot parity mismatch")
	}
	if againIndexed, err := validateCatalogSource(ctx, db); err != nil || againIndexed != indexed {
		return zero, errors.New("catalog source index/order profile changed")
	}
	if ctx.Err() != nil {
		return zero, errors.New("catalog freeze expired")
	}
	if !sealed {
		if _, e = tx.Exec(ctx, "INSERT INTO ramjet_jav.snapshot_seal(singleton,source_db,source_version,fold_version,source_count,source_sha256) VALUES(true,$1,$2,$3,$4,$5)", db.Name(), catalogMongoVersion, catalogFoldVersion, source.Count, source.SHA256[:]); e != nil {
			return zero, errors.New("cannot create catalog snapshot seal")
		}
	} else {
		var name, version, fold string
		var count int64
		var digest []byte
		if e = tx.QueryRow(ctx, "SELECT source_db,source_version,fold_version,source_count,source_sha256 FROM ramjet_jav.snapshot_seal WHERE singleton").Scan(&name, &version, &fold, &count, &digest); e != nil || name != db.Name() || version != catalogMongoVersion || fold != catalogFoldVersion || count != source.Count || !bytes.Equal(digest, source.SHA256[:]) {
			return zero, errors.New("catalog snapshot seal mismatch")
		}
	}
	if e = tx.Commit(ctx); e != nil {
		return zero, errors.New("cannot commit catalog snapshot")
	}
	return source, nil
}
