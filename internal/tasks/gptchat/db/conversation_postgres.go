package db

import (
	"bytes"
	"context"
	"errors"
	"net"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	gconfig "github.com/Laisky/go-config/v2"
	"github.com/jackc/pgx/v5/pgxpool"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

// The audit has no server-side query consumers. Store the exact BSON
// document, including unknown legacy fields, not an approximated JSON model.
// Storage encoding is independently versioned; the decoded BSON remains authoritative.
// objectid_timestamp is explicitly derived from the ObjectID, not a separately
// claimed creation event. No implicit retention or cleanup is introduced.
const conversationDDL = `CREATE SCHEMA IF NOT EXISTS ramjet_gptchat;
CREATE TABLE IF NOT EXISTS ramjet_gptchat.conversations (
 object_id bytea PRIMARY KEY CHECK (octet_length(object_id)=12),
 objectid_timestamp timestamptz NOT NULL,
 payload_bson bytea NOT NULL CHECK (octet_length(payload_bson)>=5)
);
ALTER TABLE ramjet_gptchat.conversations ADD COLUMN IF NOT EXISTS storage_codec smallint NOT NULL DEFAULT 0 CHECK (storage_codec IN (0,1));
ALTER TABLE ramjet_gptchat.conversations ADD COLUMN IF NOT EXISTS raw_len integer CHECK ((raw_len IS NULL AND storage_codec=0) OR (raw_len IS NOT NULL AND raw_len BETWEEN 5 AND 16777216));
ALTER TABLE ramjet_gptchat.conversations ALTER COLUMN payload_bson SET STORAGE EXTERNAL;
ALTER TABLE ramjet_gptchat.conversations SET (toast_tuple_target=4096);
CREATE TABLE IF NOT EXISTS ramjet_gptchat.migration_seal (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 schema_version integer NOT NULL CHECK (schema_version=1),
 source_db text NOT NULL CHECK (length(source_db)>0),
 source_count bigint NOT NULL CHECK (source_count>=0),
 source_sha256 bytea NOT NULL CHECK (octet_length(source_sha256)=32)
);`

type PostgresConversationStore struct {
	pool  *pgxpool.Pool
	codec *conversationPayloadCodec
}

func OpenPostgresConversationStore(ctx context.Context, dsn string) (*PostgresConversationStore, error) {
	if dsn == "" {
		return nil, errors.New("conversation PostgreSQL settings missing")
	}
	cfg, e := pgxpool.ParseConfig(dsn)
	if e != nil {
		return nil, errors.New("invalid conversation PostgreSQL settings")
	}
	cfg.MaxConns = 4
	cfg.MinConns = 0
	cfg.ConnConfig.ConnectTimeout = 10 * time.Second
	pool, e := pgxpool.NewWithConfig(ctx, cfg)
	if e != nil {
		return nil, errors.New("cannot initialize conversation PostgreSQL pool")
	}
	if e = pool.Ping(ctx); e != nil {
		pool.Close()
		return nil, errors.New("cannot connect conversation PostgreSQL")
	}
	codec, e := newConversationPayloadCodec()
	if e != nil {
		pool.Close()
		return nil, e
	}
	return &PostgresConversationStore{pool: pool, codec: codec}, nil
}

func (s *PostgresConversationStore) Close() { s.pool.Close(); s.codec.close() }

// DecodePayload returns exact original BSON for authorized migration/recovery
// readers. It does not query data or grant serving roles read access.
func (s *PostgresConversationStore) DecodePayload(payload []byte, codec int16, rawLen *int32) (bson.Raw, error) {
	return s.codec.decode(payload, codec, rawLen)
}

// PrepareSchema is only called by the explicit migration command, never the
// serving process. Additive codec columns and storage policy preserve all existing payload bytes.
func (s *PostgresConversationStore) PrepareSchema(ctx context.Context) error {
	tx, e := s.pool.Begin(ctx)
	if e != nil {
		return errors.New("cannot start conversation schema transaction")
	}
	defer func() { _ = tx.Rollback(context.Background()) }()
	if _, e = tx.Exec(ctx, conversationDDL); e != nil {
		return errors.New("cannot prepare conversation schema")
	}
	if e = tx.Commit(ctx); e != nil {
		return errors.New("cannot commit conversation schema")
	}
	return nil
}

func (s *PostgresConversationStore) CheckSeal(ctx context.Context, sourceDB string) error {
	var sealed bool
	if e := s.pool.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM ramjet_gptchat.migration_seal WHERE singleton AND schema_version=1 AND source_db=$1)", sourceDB).Scan(&sealed); e != nil || !sealed {
		return errors.New("conversation PostgreSQL migration seal missing")
	}
	// Fail at selected-authority startup if an old prepared table or stale
	// column grants cannot write the versioned payload. No serving DDL/read.
	var columns int
	if e := s.pool.QueryRow(ctx, `SELECT count(*) FROM pg_attribute
 WHERE attrelid='ramjet_gptchat.conversations'::regclass AND NOT attisdropped AND
 ((attname='storage_codec' AND atttypid='smallint'::regtype AND attnotnull) OR
  (attname='raw_len' AND atttypid='integer'::regtype))`).Scan(&columns); e != nil || columns != 2 {
		return errors.New("conversation PostgreSQL storage codec schema not prepared")
	}
	var writable bool
	if e := s.pool.QueryRow(ctx, `SELECT has_column_privilege(current_user,'ramjet_gptchat.conversations','storage_codec','INSERT')
 AND has_column_privilege(current_user,'ramjet_gptchat.conversations','raw_len','INSERT')
 AND has_column_privilege(current_user,'ramjet_gptchat.conversations','object_id','INSERT')
 AND has_column_privilege(current_user,'ramjet_gptchat.conversations','objectid_timestamp','INSERT')
 AND has_column_privilege(current_user,'ramjet_gptchat.conversations','payload_bson','INSERT')`).Scan(&writable); e != nil || !writable {
		return errors.New("conversation PostgreSQL storage codec grants missing")
	}
	return nil
}

func rawID(raw bson.Raw) (primitive.ObjectID, error) {
	if e := validateConversationRaw(raw); e != nil {
		return primitive.NilObjectID, errors.New("invalid conversation BSON")
	}
	id, ok := raw.Lookup("_id").ObjectIDOK()
	if !ok {
		return primitive.NilObjectID, errors.New("conversation source ID is not an ObjectID")
	}
	return id, nil
}

// Insert preserves ordinary append behavior. Equal explicit IDs are not
// treated as a new write; unlike migration replay, serving inserts fail on conflict.
func (s *PostgresConversationStore) Insert(ctx context.Context, doc *OpenaiConservation) (primitive.ObjectID, error) {
	if doc == nil {
		return primitive.NilObjectID, errors.New("missing conversation")
	}
	copyDoc := *doc
	if copyDoc.ID.IsZero() {
		copyDoc.ID = primitive.NewObjectID()
	}
	raw, e := bson.Marshal(&copyDoc)
	if e != nil {
		return primitive.NilObjectID, errors.New("cannot encode conversation")
	}
	payload, codec, rawLen, e := s.codec.encode(raw)
	if e != nil {
		return primitive.NilObjectID, e
	}
	if _, e = s.pool.Exec(ctx, "INSERT INTO ramjet_gptchat.conversations(object_id,objectid_timestamp,payload_bson,storage_codec,raw_len) VALUES($1,$2,$3,$4,$5)", copyDoc.ID[:], copyDoc.ID.Timestamp(), payload, codec, rawLen); e != nil {
		return primitive.NilObjectID, errors.New("cannot insert PostgreSQL conversation")
	}
	return copyDoc.ID, nil
}

// ImportRaw is idempotent only for byte-identical BSON and never overwrites a
// different existing record. PostgreSQL unique-key arbitration covers racing imports.
func (s *PostgresConversationStore) ImportRaw(ctx context.Context, raw bson.Raw) error {
	id, e := rawID(raw)
	if e != nil {
		return e
	}
	payload, codec, rawLen, e := s.codec.encode(raw)
	if e != nil {
		return e
	}
	tag, e := s.pool.Exec(ctx, "INSERT INTO ramjet_gptchat.conversations(object_id,objectid_timestamp,payload_bson,storage_codec,raw_len) VALUES($1,$2,$3,$4,$5) ON CONFLICT(object_id) DO NOTHING", id[:], id.Timestamp(), payload, codec, rawLen)
	if e != nil {
		return errors.New("cannot import conversation")
	}
	if tag.RowsAffected() == 1 {
		return nil
	}
	var existing []byte
	var existingCodec int16
	var existingLen *int32
	var existingTimestamp time.Time
	if e = s.pool.QueryRow(ctx, "SELECT payload_bson,storage_codec,raw_len,objectid_timestamp FROM ramjet_gptchat.conversations WHERE object_id=$1", id[:]).Scan(&existing, &existingCodec, &existingLen, &existingTimestamp); e != nil || !existingTimestamp.Equal(id.Timestamp()) {
		return errors.New("conversation import content conflict")
	}
	decoded, e := s.codec.decode(existing, existingCodec, existingLen)
	if e != nil || !bytes.Equal(decoded, raw) {
		return errors.New("conversation import content conflict")
	}
	return nil
}

var conversationPG struct {
	sync.Mutex
	store *PostgresConversationStore
}

// Build the connection string from resource-oriented runtime fields rather
// than requiring a duplicate credential-bearing DSN in the secret vault.
func configuredPostgresDSN() (string, error) {
	const prefix = "db.openai.conversation_postgres."
	host := gconfig.Shared.GetString(prefix + "host")
	database := gconfig.Shared.GetString(prefix + "database")
	user := gconfig.Shared.GetString(prefix + "user")
	password := gconfig.Shared.GetString(prefix + "password")
	port := gconfig.Shared.GetString(prefix + "port")
	if port == "" {
		port = "5432"
	}
	number, e := strconv.Atoi(port)
	sslmode := gconfig.Shared.GetString(prefix + "sslmode")
	if host == "" || database == "" || user == "" || password == "" || strings.ContainsAny(database, "/?#") || e != nil || number < 1 || number > 65535 {
		return "", errors.New("conversation PostgreSQL settings missing or invalid")
	}
	switch sslmode {
	case "disable", "require", "verify-ca", "verify-full":
	default:
		return "", errors.New("explicit conversation PostgreSQL transport mode required")
	}
	u := url.URL{Scheme: "postgresql", Host: net.JoinHostPort(host, strconv.Itoa(number)), Path: "/" + database, User: url.UserPassword(user, password)}
	u.RawQuery = url.Values{"sslmode": []string{sslmode}}.Encode()
	return u.String(), nil
}

func configuredConversationStore(ctx context.Context) (*PostgresConversationStore, error) {
	conversationPG.Lock()
	defer conversationPG.Unlock()
	if conversationPG.store != nil {
		return conversationPG.store, nil
	}
	dsn, e := configuredPostgresDSN()
	if e != nil {
		return nil, e
	}
	store, e := OpenPostgresConversationStore(ctx, dsn)
	if e != nil {
		return nil, e
	}
	if e = store.CheckSeal(ctx, gconfig.Shared.GetString("db.openai.db")); e != nil {
		store.Close()
		return nil, e
	}
	conversationPG.store = store
	return store, nil
}

var conversationAuthority struct {
	sync.RWMutex
	mode string
}

func configuredConversationMode() string {
	mode := gconfig.Shared.GetString("db.openai.conversation_backend")
	if mode == "" {
		return "mongo"
	}
	return mode
}

// VerifyConversationBackend validates and pins explicit authority before
// serving routes. A running process cannot flip storage on config reload;
// cutover requires a coordinated restart of both writers.
func VerifyConversationBackend(ctx context.Context) error {
	mode := configuredConversationMode()
	conversationAuthority.Lock()
	defer conversationAuthority.Unlock()
	if conversationAuthority.mode != "" && conversationAuthority.mode != mode {
		return errors.New("conversation storage authority change requires restart")
	}
	switch mode {
	case "mongo":
	case "postgres":
		if _, e := configuredConversationStore(ctx); e != nil {
			return e
		}
	default:
		return errors.New("unknown conversation storage backend")
	}
	conversationAuthority.mode = mode
	return nil
}

func selectedConversationMode() string {
	conversationAuthority.RLock()
	defer conversationAuthority.RUnlock()
	if conversationAuthority.mode != "" {
		return conversationAuthority.mode
	}
	// Direct callers before task setup retain the existing lazy behavior.
	return configuredConversationMode()
}

// InsertConversation uses exactly one selected authority. No dual write or
// fallback is attempted if the configured database is unavailable.
func InsertConversation(ctx context.Context, doc *OpenaiConservation) (primitive.ObjectID, error) {
	switch selectedConversationMode() {
	case "mongo":
		mongo, e := GetOpenaiDB()
		if e != nil {
			return primitive.NilObjectID, errors.New("cannot connect Mongo conversation database")
		}
		ret, e := mongo.GetCol("conservations").InsertOne(ctx, doc)
		if e != nil {
			return primitive.NilObjectID, errors.New("cannot insert Mongo conversation")
		}
		id, ok := ret.InsertedID.(primitive.ObjectID)
		if !ok {
			return primitive.NilObjectID, errors.New("unexpected Mongo conversation ID")
		}
		return id, nil
	case "postgres":
		store, e := configuredConversationStore(ctx)
		if e != nil {
			return primitive.NilObjectID, e
		}
		return store.Insert(ctx, doc)
	default:
		return primitive.NilObjectID, errors.New("unknown conversation storage backend")
	}
}
