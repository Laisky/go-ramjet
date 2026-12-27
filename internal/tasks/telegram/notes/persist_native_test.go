package notes

import (
	"context"
	"errors"
	"html"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"

	"github.com/Laisky/go-ramjet/library/log"
)

type fixtureTransport struct {
	status  int
	content string
	failure error
	reader  io.ReadCloser
}

func (f fixtureTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if f.failure != nil {
		return nil, f.failure
	}
	if f.reader == nil {
		f.reader = io.NopCloser(strings.NewReader("<html><head>" + strings.Repeat("<meta>", 7) + "<meta content='" + html.EscapeString(f.content) + "'></head></html>"))
	}
	return &http.Response{StatusCode: f.status, Body: f.reader, Header: make(http.Header), Request: req}, nil
}

type failingBody struct{}

func (failingBody) Read([]byte) (int, error) { return 0, errors.New("synthetic body failure") }
func (failingBody) Close() error             { return nil }

func TestNativeFetchedNotePersists(t *testing.T) {
	if os.Getenv("RAMJET_NOTES_FIXTURE") != "owned-native-synthetic" {
		t.Skip("owned disposable Mongo fixture required")
	}
	addr := os.Getenv("RAMJET_NOTES_MONGO_ADDR")
	host, _, e := net.SplitHostPort(addr)
	require.NoError(t, e)
	require.Equal(t, "127.0.0.1", host)
	ctx, cancel := context.WithTimeout(t.Context(), 90*time.Second)
	defer cancel()
	client, e := mongo.Connect(ctx, options.Client().ApplyURI("mongodb://fixture_root:fixture-root-password@"+addr+"/?authSource=admin"))
	require.NoError(t, e)
	defer client.Disconnect(ctx)
	db := client.Database("fixture")
	col := db.Collection("notes")
	_, e = col.Indexes().CreateOne(ctx, mongo.IndexModel{Keys: bson.D{{Key: "post_id", Value: 1}}, Options: options.Index().SetUnique(true)})
	require.NoError(t, e)
	service := &Service{logger: log.Logger, col: col}
	orig := http.DefaultClient
	t.Cleanup(func() { http.DefaultClient = orig })
	fetch := func(postID int, transport fixtureTransport) error {
		http.DefaultClient = &http.Client{Transport: transport}
		return service.FetchContent(ctx, postID)
	}
	read := func(id int) bson.Raw {
		t.Helper()
		var raw bson.Raw
		require.NoError(t, col.FindOne(ctx, bson.D{{Key: "post_id", Value: id}}).Decode(&raw))
		return raw
	}
	history := func(raw bson.Raw) []bson.RawValue {
		t.Helper()
		arr, ok := raw.Lookup("history").ArrayOK()
		require.True(t, ok)
		vals, e := arr.Values()
		require.NoError(t, e)
		return vals
	}
	require.NoError(t, fetch(42, fixtureTransport{status: 200, content: "synthetic first"}))
	count, e := col.CountDocuments(ctx, bson.D{{Key: "post_id", Value: 42}})
	require.NoError(t, e)
	require.EqualValues(t, 1, count, "a valid fetched note must persist")
	first := read(42)
	require.Equal(t, "synthetic first", first.Lookup("content").StringValue())
	require.Equal(t, contentDigest("synthetic first"), first.Lookup("digest").StringValue())
	require.Empty(t, history(first))
	require.Equal(t, first.Lookup("created_at").DateTime(), first.Lookup("updated_at").DateTime())
	require.NoError(t, fetch(42, fixtureTransport{status: 200, content: "synthetic first"}))
	require.Equal(t, first, read(42), "identical fetch must preserve all bytes")
	require.NoError(t, fetch(42, fixtureTransport{status: 200, content: "synthetic changed"}))
	changed := read(42)
	require.Equal(t, first.Lookup("_id"), changed.Lookup("_id"))
	require.Equal(t, first.Lookup("created_at"), changed.Lookup("created_at"))
	require.Equal(t, "synthetic changed", changed.Lookup("content").StringValue())
	h := history(changed)
	require.Len(t, h, 1)
	require.Equal(t, "synthetic first", h[0].Document().Lookup("content").StringValue())
	require.Equal(t, first.Lookup("updated_at"), h[0].Document().Lookup("created_at"))

	// Preserve arbitrary old history order/unknown fields and known reference.
	// Stale digest equal to incoming content must not suppress a true revision.
	created := primitive.DateTime(11000)
	_, e = col.InsertOne(ctx, bson.D{{Key: "post_id", Value: 7}, {Key: "content", Value: "legacy old"}, {Key: "digest", Value: contentDigest("legacy revised")}, {Key: "created_at", Value: created}, {Key: "arweave_id", Value: "synthetic-ref"}, {Key: "unknown", Value: bson.D{{Key: "x", Value: 1}}}, {Key: "history", Value: bson.A{bson.D{{Key: "content", Value: "legacy older"}, {Key: "unmodeled", Value: true}}, bson.D{{Key: "content", Value: "oldest"}, {Key: "extra", Value: "keep"}}}}})
	require.NoError(t, e)
	legacy := read(7)
	require.NoError(t, fetch(7, fixtureTransport{status: 200, content: "legacy old"}))
	require.Equal(t, legacy, read(7), "unchanged legacy content leaves stale digest unchanged")
	require.NoError(t, fetch(7, fixtureTransport{status: 200, content: "legacy revised"}))
	revised := read(7)
	require.Equal(t, legacy.Lookup("created_at"), revised.Lookup("created_at"))
	require.Equal(t, legacy.Lookup("arweave_id"), revised.Lookup("arweave_id"))
	require.Equal(t, legacy.Lookup("unknown"), revised.Lookup("unknown"))
	beforeHist, afterHist := history(legacy), history(revised)
	require.Len(t, afterHist, 3)
	require.Equal(t, beforeHist, afterHist[:2])
	entry := afterHist[2].Document()
	require.Equal(t, "legacy old", entry.Lookup("content").StringValue())
	require.Equal(t, contentDigest("legacy old"), entry.Lookup("digest").StringValue())
	require.Equal(t, int64(created), entry.Lookup("created_at").DateTime())

	// Missing digest and historical null history are not rewritten on no-op.
	_, e = col.InsertOne(ctx, bson.D{{Key: "post_id", Value: 8}, {Key: "content", Value: "missing digest"}, {Key: "created_at", Value: created}, {Key: "history", Value: nil}})
	require.NoError(t, e)
	absent := read(8)
	require.NoError(t, fetch(8, fixtureTransport{status: 200, content: "missing digest"}))
	require.Equal(t, absent, read(8))
	require.NoError(t, fetch(8, fixtureTransport{status: 200, content: "new digest"}))
	h = history(read(8))
	require.Len(t, h, 1)
	require.Equal(t, contentDigest("missing digest"), h[0].Document().Lookup("digest").StringValue())

	// Missing history and both timestamps remain unknown, not fabricated.
	_, e = col.InsertOne(ctx, bson.D{{Key: "post_id", Value: 9}, {Key: "content", Value: "legacy unknown timestamp"}, {Key: "extra", Value: true}})
	require.NoError(t, e)
	require.NoError(t, fetch(9, fixtureTransport{status: 200, content: "legacy timestamp revised"}))
	unknown := read(9)
	h = history(unknown)
	require.Len(t, h, 1)
	require.Zero(t, h[0].Document().Lookup("created_at").Type)
	require.True(t, unknown.Lookup("extra").Boolean())
	// Reject malformed history/digest/update timestamp rather than dropping data.
	for i, field := range []bson.E{{Key: "history", Value: "not an array"}, {Key: "digest", Value: bson.A{"bad"}}, {Key: "updated_at", Value: "bad date"}} {
		id := 200 + i
		_, e = col.InsertOne(ctx, bson.D{{Key: "post_id", Value: id}, {Key: "content", Value: "old"}, field})
		require.NoError(t, e)
		raw := read(id)
		_, e = service.persistNote(ctx, id, "new")
		require.Error(t, e)
		require.Equal(t, raw, read(id))
	}
	concurrent := func(id int, values []string) int {
		var wg sync.WaitGroup
		results := make(chan bool, len(values))
		errs := make(chan error, len(values))
		start := make(chan struct{})
		for _, v := range values {
			wg.Add(1)
			go func(v string) {
				defer wg.Done()
				<-start
				changed, e := service.persistNote(ctx, id, v)
				results <- changed
				errs <- e
			}(v)
		}
		close(start)
		wg.Wait()
		close(results)
		close(errs)
		for e := range errs {
			require.NoError(t, e)
		}
		var n int
		for changed := range results {
			if changed {
				n++
			}
		}
		return n
	}
	repeated := make([]string, 12)
	for i := range repeated {
		repeated[i] = "identical"
	}
	require.Equal(t, 1, concurrent(100, repeated))
	count, e = col.CountDocuments(ctx, bson.D{{Key: "post_id", Value: 100}})
	require.NoError(t, e)
	require.EqualValues(t, 1, count)
	require.Empty(t, history(read(100)))
	for i := range repeated {
		repeated[i] = "identical changed"
	}
	require.Equal(t, 1, concurrent(100, repeated))
	require.Len(t, history(read(100)), 1)
	require.Equal(t, 2, concurrent(100, []string{"conflict A", "conflict B"}))
	final := read(100)
	h = history(final)
	require.Len(t, h, 3)
	revisions := []string{final.Lookup("content").StringValue()}
	for _, v := range h {
		revisions = append(revisions, v.Document().Lookup("content").StringValue())
	}
	require.ElementsMatch(t, []string{"identical", "identical changed", "conflict A", "conflict B"}, revisions)
	latest, e := service.GetLatestPostID(ctx)
	require.NoError(t, e)
	require.Equal(t, 202, latest)
	emptyReader := &Service{col: db.Collection("missing_latest")}
	latest, e = emptyReader.GetLatestPostID(ctx)
	require.NoError(t, e)
	require.Zero(t, latest)
	invalid := db.Collection("invalid_latest")
	_, e = invalid.InsertOne(ctx, bson.D{{Key: "post_id", Value: "synthetic invalid identifier"}})
	require.NoError(t, e)
	invalidReader := &Service{col: invalid}
	_, e = invalidReader.GetLatestPostID(ctx)
	require.EqualError(t, e, "get latest post id failed")

	// No accidental writes from unsuccessful HTTP responses, missing metadata
	// or transport/body read errors.
	require.Error(t, fetch(101, fixtureTransport{failure: errors.New("synthetic transport error")}))
	require.Error(t, fetch(102, fixtureTransport{status: 200, reader: failingBody{}}))
	require.Error(t, fetch(103, fixtureTransport{status: 500, content: "not a real note"}))
	require.NoError(t, fetch(104, fixtureTransport{status: 404, content: "not a real note"}))
	require.NoError(t, fetch(105, fixtureTransport{status: 200, content: ""}))
	require.NoError(t, fetch(106, fixtureTransport{status: 200, reader: io.NopCloser(strings.NewReader("<html><head><malformed"))}))
	count, e = col.CountDocuments(ctx, bson.D{{Key: "post_id", Value: bson.D{{Key: "$gte", Value: 101}, {Key: "$lte", Value: 106}}}})
	require.NoError(t, e)
	require.Zero(t, count)

	// Binary CAS semantics are independent of a legacy collection collation.
	require.NoError(t, db.CreateCollection(ctx, "case_collated", options.CreateCollection().SetCollation(&options.Collation{Locale: "en", Strength: 2})))
	collated := db.Collection("case_collated")
	_, e = collated.Indexes().CreateOne(ctx, mongo.IndexModel{Keys: bson.D{{Key: "post_id", Value: 1}}, Options: options.Index().SetUnique(true)})
	require.NoError(t, e)
	collatedWriter := &Service{col: collated, logger: log.Logger}
	ok, e := collatedWriter.persistNote(ctx, 1, "Case")
	require.NoError(t, e)
	require.True(t, ok)
	ok, e = collatedWriter.persistNote(ctx, 1, "case")
	require.NoError(t, e)
	require.True(t, ok)
	var caseRaw bson.Raw
	require.NoError(t, collated.FindOne(ctx, bson.D{{Key: "post_id", Value: 1}}).Decode(&caseRaw))
	require.Equal(t, "case", caseRaw.Lookup("content").StringValue())
	require.Equal(t, "Case", history(caseRaw)[0].Document().Lookup("content").StringValue())
	// No automatic index creation, conversion, cleanup or unsafe upsert.
	for _, tc := range []struct {
		name string
		opts *options.IndexOptions
	}{
		{"missing", nil}, {"nonunique", options.Index()}, {"sparse", options.Index().SetUnique(true).SetSparse(true)},
		{"partial", options.Index().SetUnique(true).SetPartialFilterExpression(bson.D{{Key: "flag", Value: true}})},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := db.Collection("index_" + tc.name)
			require.NoError(t, db.CreateCollection(ctx, c.Name()))
			if tc.opts != nil {
				_, e := c.Indexes().CreateOne(ctx, mongo.IndexModel{Keys: bson.D{{Key: "post_id", Value: 1}}, Options: tc.opts})
				require.NoError(t, e)
			}
			writer := &Service{col: c, logger: log.Logger}
			_, e := writer.persistNote(ctx, 1, "must not persist")
			require.ErrorContains(t, e, "unique post_id index")
			n, e := c.CountDocuments(ctx, bson.D{})
			require.NoError(t, e)
			require.Zero(t, n)
			_, e = c.InsertOne(ctx, bson.D{{Key: "post_id", Value: 1}, {Key: "content", Value: "old"}})
			require.NoError(t, e)
			_, e = writer.persistNote(ctx, 1, "must not overwrite")
			require.ErrorContains(t, e, "unique post_id index")
			var raw bson.Raw
			require.NoError(t, c.FindOne(ctx, bson.D{{Key: "post_id", Value: 1}}).Decode(&raw))
			require.Equal(t, "old", raw.Lookup("content").StringValue())
		})
	}
}
