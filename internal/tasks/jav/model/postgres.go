package model

import (
	"context"
	"errors"
	"net"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	gconfig "github.com/Laisky/go-config/v2"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"

	"github.com/Laisky/go-ramjet/library/db/mongosearch"
)

const MaxSearchQueryBytes = 512
const catalogMongoVersion = "6.0.28"
const catalogFoldVersion = "mongo-6.0.28-pcre-literal-v1"

// The generated table is the observed fixed Mongo 6 PCRE case equivalence,
// not locale-dependent PostgreSQL lower/ILIKE or current Go Unicode folding.
type foldRange struct{ lo, hi, step, delta rune }

func foldRune(c rune) rune {
	i := sort.Search(len(mongo6FoldRanges), func(i int) bool { return mongo6FoldRanges[i].hi >= c })
	if i < len(mongo6FoldRanges) {
		r := mongo6FoldRanges[i]
		if c >= r.lo && (c-r.lo)%r.step == 0 {
			return c + r.delta
		}
	}
	return c
}
func foldLiteral(s string) []byte { return []byte(strings.Map(foldRune, s)) }

const catalogDDL = `CREATE SCHEMA IF NOT EXISTS ramjet_jav;
CREATE TABLE IF NOT EXISTS ramjet_jav.catalog_records(
 collection text NOT NULL CHECK(collection IN ('actress','fulltext','movies')),
 object_id bytea NOT NULL CHECK(octet_length(object_id)=12),
 ordinal bigint NOT NULL CHECK(ordinal>0),
 payload_bson bytea NOT NULL CHECK(octet_length(payload_bson)>=5),
 folded_word bytea,
 PRIMARY KEY(collection,object_id),
 UNIQUE(collection,ordinal),
 CHECK(collection='fulltext' OR folded_word IS NULL)
);
CREATE TABLE IF NOT EXISTS ramjet_jav.snapshot_seal(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 source_db text NOT NULL CHECK(length(source_db)>0),
 source_version text NOT NULL,
 fold_version text NOT NULL,
 source_count bigint NOT NULL CHECK(source_count>=0),
 source_sha256 bytea NOT NULL CHECK(octet_length(source_sha256)=32)
);`

type PostgresCatalog struct{ pool *pgxpool.Pool }

func OpenPostgresCatalog(ctx context.Context, dsn string) (*PostgresCatalog, error) {
	if dsn == "" {
		return nil, errors.New("catalog PostgreSQL settings missing")
	}
	cfg, e := pgxpool.ParseConfig(dsn)
	if e != nil {
		return nil, errors.New("invalid catalog PostgreSQL settings")
	}
	cfg.MaxConns = 12
	cfg.MinConns = 0
	cfg.ConnConfig.ConnectTimeout = 10 * time.Second
	pool, e := pgxpool.NewWithConfig(ctx, cfg)
	if e != nil {
		return nil, errors.New("cannot initialize catalog PostgreSQL")
	}
	if e = pool.Ping(ctx); e != nil {
		pool.Close()
		return nil, errors.New("cannot connect catalog PostgreSQL")
	}
	return &PostgresCatalog{pool: pool}, nil
}
func (s *PostgresCatalog) Close() { s.pool.Close() }
func (s *PostgresCatalog) PrepareSchema(ctx context.Context) error {
	tx, e := s.pool.Begin(ctx)
	if e != nil {
		return errors.New("cannot start catalog schema transaction")
	}
	defer func() { _ = tx.Rollback(context.Background()) }()
	if _, e = tx.Exec(ctx, catalogDDL); e != nil {
		return errors.New("cannot prepare catalog schema")
	}
	if e = tx.Commit(ctx); e != nil {
		return errors.New("cannot commit catalog schema")
	}
	return nil
}
func (s *PostgresCatalog) CheckSeal(ctx context.Context, sourceDB string) error {
	var ok bool
	if e := s.pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM ramjet_jav.snapshot_seal WHERE singleton AND source_db=$1 AND source_version=$2 AND fold_version=$3)", sourceDB, catalogMongoVersion, catalogFoldVersion).Scan(&ok); e != nil || !ok {
		return errors.New("catalog PostgreSQL verified snapshot seal missing")
	}
	return nil
}
func (s *PostgresCatalog) document(ctx context.Context, collection string, id primitive.ObjectID, dst any) error {
	var raw []byte
	e := s.pool.QueryRow(ctx, "SELECT payload_bson FROM ramjet_jav.catalog_records WHERE collection=$1 AND object_id=$2", collection, id[:]).Scan(&raw)
	if errors.Is(e, pgx.ErrNoRows) {
		return mongo.ErrNoDocuments
	}
	if e != nil {
		return errors.New("catalog PostgreSQL lookup failed")
	}
	if e = bson.Unmarshal(raw, dst); e != nil {
		return errors.New("invalid catalog document")
	}
	return nil
}
func (s *PostgresCatalog) Movie(ctx context.Context, id primitive.ObjectID) (*Movie, error) {
	v := new(Movie)
	if e := s.document(ctx, "movies", id, v); e != nil {
		return nil, e
	}
	return v, nil
}
func (s *PostgresCatalog) Actress(ctx context.Context, id primitive.ObjectID) (*Actress, error) {
	v := new(Actress)
	if e := s.document(ctx, "actress", id, v); e != nil {
		return nil, e
	}
	return v, nil
}

// SearchFulltext uses an exact UTF-8 literal byte substring after fixed folding,
// including empty query and NUL-containing stored strings. NULL/missing word is
// not a regex match. Frozen source ordinal preserves the qualified forward
// collection-scan first 30 results, not a newly invented sort.
func (s *PostgresCatalog) SearchFulltext(ctx context.Context, query string) ([]Fulltext, error) {
	if e := mongosearch.ValidateQuery(query, MaxSearchQueryBytes); e != nil {
		return nil, e
	}
	rows, e := s.pool.Query(ctx, "SELECT payload_bson FROM ramjet_jav.catalog_records WHERE collection='fulltext' AND position($1::bytea in folded_word)>0 ORDER BY ordinal LIMIT 30", foldLiteral(query))
	if e != nil {
		return nil, errors.New("catalog PostgreSQL search failed")
	}
	defer rows.Close()
	var out []Fulltext
	for rows.Next() {
		var raw []byte
		var row Fulltext
		if e = rows.Scan(&raw); e != nil {
			return nil, errors.New("catalog search scan failed")
		}
		if e = bson.Unmarshal(raw, &row); e != nil {
			return nil, errors.New("invalid catalog search document")
		}
		out = append(out, row)
	}
	if rows.Err() != nil {
		return nil, errors.New("catalog PostgreSQL search interrupted")
	}
	return out, nil
}

var postgresCatalog *PostgresCatalog

func configuredCatalogDSN() (string, error) {
	const prefix = "db.jav.postgres."
	host := gconfig.S.GetString(prefix + "host")
	db := gconfig.S.GetString(prefix + "database")
	user := gconfig.S.GetString(prefix + "user")
	password := gconfig.S.GetString(prefix + "password")
	port := gconfig.S.GetString(prefix + "port")
	if port == "" {
		port = "5432"
	}
	n, e := strconv.Atoi(port)
	mode := gconfig.S.GetString(prefix + "sslmode")
	if host == "" || db == "" || user == "" || password == "" || strings.ContainsAny(db, "/?#") || e != nil || n < 1 || n > 65535 {
		return "", errors.New("catalog PostgreSQL settings missing or invalid")
	}
	switch mode {
	case "disable", "require", "verify-ca", "verify-full":
	default:
		return "", errors.New("explicit catalog PostgreSQL transport mode required")
	}
	u := url.URL{Scheme: "postgresql", Host: net.JoinHostPort(host, strconv.Itoa(n)), Path: "/" + db, User: url.UserPassword(user, password)}
	u.RawQuery = url.Values{"sslmode": []string{mode}}.Encode()
	return u.String(), nil
}

func FindMovie(ctx context.Context, id primitive.ObjectID) (*Movie, error) {
	if postgresCatalog != nil {
		return postgresCatalog.Movie(ctx, id)
	}
	v := new(Movie)
	if e := GetColMovie().FindOne(ctx, bson.M{"_id": id}).Decode(v); e != nil {
		return nil, e
	}
	return v, nil
}
func FindActress(ctx context.Context, id primitive.ObjectID) (*Actress, error) {
	if postgresCatalog != nil {
		return postgresCatalog.Actress(ctx, id)
	}
	v := new(Actress)
	if e := GetColActress().FindOne(ctx, bson.M{"_id": id}).Decode(v); e != nil {
		return nil, e
	}
	return v, nil
}
func FulltextFilter(query string) bson.D {
	return bson.D{{Key: "word", Value: mongosearch.LiteralSubstring(query)}}
}
func SearchFulltext(ctx context.Context, query string) ([]Fulltext, error) {
	if e := mongosearch.ValidateQuery(query, MaxSearchQueryBytes); e != nil {
		return nil, e
	}
	if postgresCatalog != nil {
		return postgresCatalog.SearchFulltext(ctx, query)
	}
	cur, e := GetColFulltext().Find(ctx, FulltextFilter(query), options.Find().SetLimit(30))
	if e != nil {
		return nil, e
	}
	var rows []Fulltext
	if e = cur.All(ctx, &rows); e != nil {
		return nil, e
	}
	return rows, nil
}

// projection validates legacy Mongo model shape and retains exact payload.
// For wrong-type fields (including regex-matching arrays) migration fails
// instead of changing baseline decoder/error semantics.
func projection(collection string, raw bson.Raw) (primitive.ObjectID, []byte, error) {
	if e := raw.Validate(); e != nil {
		return primitive.NilObjectID, nil, errors.New("invalid catalog BSON")
	}
	id, ok := raw.Lookup("_id").ObjectIDOK()
	if !ok {
		return primitive.NilObjectID, nil, errors.New("catalog ID must be ObjectID")
	}
	var dst any
	switch collection {
	case "actress":
		dst = new(Actress)
	case "movies":
		dst = new(Movie)
	case "fulltext":
		dst = new(Fulltext)
	default:
		return primitive.NilObjectID, nil, errors.New("unknown catalog collection")
	}
	if e := bson.Unmarshal(raw, dst); e != nil {
		return primitive.NilObjectID, nil, errors.New("noncanonical catalog document shape")
	}
	if collection != "fulltext" {
		return id, nil, nil
	}
	value := raw.Lookup("word")
	switch value.Type {
	case 0, bson.TypeNull, bson.TypeUndefined:
		return id, nil, nil
	case bson.TypeString:
		word := value.StringValue()
		if !utf8.ValidString(word) {
			return primitive.NilObjectID, nil, errors.New("invalid catalog word UTF-8")
		}
		return id, foldLiteral(word), nil
	default:
		return primitive.NilObjectID, nil, errors.New("noncanonical catalog word type")
	}
}
