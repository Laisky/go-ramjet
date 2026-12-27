package notes

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// Unique post_id was the historical Python writer invariant. Verify it
// before a mutation; do not create/drop indexes or repair duplicate data
// automatically. An absent/partial/sparse/nonunique index fails this note
// write visibly, without affecting other services.
func (s *Service) verifyPostIDIndex(ctx context.Context) error {
	cursor, e := s.col.Indexes().List(ctx)
	if e != nil {
		return errors.New("cannot inspect Telegram note uniqueness index")
	}
	defer cursor.Close(ctx)
	for cursor.Next(ctx) {
		raw := cursor.Current
		unique, ok := raw.Lookup("unique").BooleanOK()
		if !ok || !unique {
			continue
		}
		if sparse, ok := raw.Lookup("sparse").BooleanOK(); ok && sparse {
			continue
		}
		if raw.Lookup("partialFilterExpression").Type != 0 {
			continue
		}
		key, ok := raw.Lookup("key").DocumentOK()
		if !ok {
			continue
		}
		el, e := key.Elements()
		if e != nil || len(el) != 1 || el[0].Key() != "post_id" {
			continue
		}
		v := el[0].Value()
		if n, ok := v.Int32OK(); ok && (n == 1 || n == -1) {
			return nil
		}
		if n, ok := v.Int64OK(); ok && (n == 1 || n == -1) {
			return nil
		}
	}
	if cursor.Err() != nil {
		return errors.New("cannot inspect Telegram note uniqueness index")
	}
	return errors.New("Telegram note writes require a full unique post_id index")
}

func contentDigest(s string) string {
	digest := sha256.Sum256([]byte(s))
	return hex.EncodeToString(digest[:])
}

// exactField distinguishes missing vs present-null, and uses an explicit
// equality operator so arbitrary existing content cannot become a filter.
func exactField(raw bson.Raw, key string) bson.E {
	v := raw.Lookup(key)
	if v.Type == 0 {
		return bson.E{Key: key, Value: bson.D{{Key: "$exists", Value: false}}}
	}
	return bson.E{Key: key, Value: bson.D{{Key: "$eq", Value: v}, {Key: "$exists", Value: true}}}
}

const maxNoteWriteAttempts = 8

// persistNote uses the stored content as the authoritative revision. Identical
// content does not change timestamps/history (including legacy absent or
// stale digest). For changes compute the correct old digest from old bytes;
// append a single history item without replacing existing history or fields.
// CAS retry protects concurrent revisions. Full unique post_id index makes
// ordinary Mongo-generated-ID inserts race-safe; no cross-collection transaction.
func (s *Service) persistNote(ctx context.Context, postID int, content string) (bool, error) {
	if content == "" {
		return false, nil
	}
	digest := contentDigest(content)
	verifiedIndex := false
	for attempt := 0; attempt < maxNoteWriteAttempts; attempt++ {
		var raw bson.Raw
		e := s.col.FindOne(ctx, bson.D{{Key: "post_id", Value: postID}}).Decode(&raw)
		if errors.Is(e, mongo.ErrNoDocuments) {
			if !verifiedIndex {
				if e = s.verifyPostIDIndex(ctx); e != nil {
					return false, e
				}
				verifiedIndex = true
			}
			now := time.Now().UTC().Truncate(time.Millisecond)
			_, e = s.col.InsertOne(ctx, bson.D{{Key: "post_id", Value: postID}, {Key: "content", Value: content}, {Key: "digest", Value: digest}, {Key: "created_at", Value: now}, {Key: "updated_at", Value: now}, {Key: "history", Value: bson.A{}}})
			if mongo.IsDuplicateKeyError(e) {
				continue
			}
			if e != nil {
				return false, errors.New("insert Telegram note failed")
			}
			return true, nil
		}
		if e != nil {
			return false, errors.New("read Telegram note failed")
		}
		previous, ok := raw.Lookup("content").StringValueOK()
		if !ok {
			return false, errors.New("invalid existing Telegram note content")
		}
		if previous == content {
			return false, nil
		}
		switch raw.Lookup("digest").Type {
		case 0, bson.TypeNull, bson.TypeString:
		default:
			return false, errors.New("invalid existing Telegram note digest")
		}
		switch raw.Lookup("updated_at").Type {
		case 0, bson.TypeNull, bson.TypeDateTime:
		default:
			return false, errors.New("invalid existing Telegram note update timestamp")
		}

		if !verifiedIndex {
			if e = s.verifyPostIDIndex(ctx); e != nil {
				return false, e
			}
			verifiedIndex = true
		}
		id, ok := raw.Lookup("_id").ObjectIDOK()
		if !ok {
			return false, errors.New("invalid existing Telegram note ID")
		}
		// Historical dates may be missing; do not invent history timestamps.
		history := bson.D{{Key: "content", Value: previous}, {Key: "digest", Value: contentDigest(previous)}}
		if date, ok := raw.Lookup("updated_at").DateTimeOK(); ok {
			history = append(history, bson.E{Key: "created_at", Value: primitive.DateTime(date)})
		} else if date, ok := raw.Lookup("created_at").DateTimeOK(); ok {
			history = append(history, bson.E{Key: "created_at", Value: primitive.DateTime(date)})
		}
		filter := bson.D{{Key: "_id", Value: id}, {Key: "post_id", Value: postID}, exactField(raw, "content"), exactField(raw, "digest"), exactField(raw, "updated_at")}
		now := time.Now().UTC().Truncate(time.Millisecond)
		set := bson.D{{Key: "content", Value: content}, {Key: "digest", Value: digest}, {Key: "updated_at", Value: now}}
		var update bson.D
		switch raw.Lookup("history").Type {
		case bson.TypeArray:
			update = bson.D{{Key: "$set", Value: set}, {Key: "$push", Value: bson.D{{Key: "history", Value: history}}}}
		case 0, bson.TypeNull:
			// Only replace a missing/null history if it remains missing/null.
			filter = append(filter, exactField(raw, "history"))
			set = append(set, bson.E{Key: "history", Value: bson.A{history}})
			update = bson.D{{Key: "$set", Value: set}}
		default:
			return false, errors.New("invalid existing Telegram note history")
		}
		result, e := s.col.UpdateOne(ctx, filter, update, options.Update().SetCollation(&options.Collation{Locale: "simple"}))
		if e != nil {
			return false, errors.New("update Telegram note failed")
		}
		if result.MatchedCount == 1 {
			return true, nil
		}
		// Another writer won the race; load its authoritative revision.
	}
	return false, errors.New("Telegram note write contention exceeded retry budget")
}
