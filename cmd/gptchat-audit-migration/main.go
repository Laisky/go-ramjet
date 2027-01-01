// Command gptchat-audit-migration prepares and reconciles the append-only
// GPTChat conversation audit store. Never run import without verified freeze.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"
	"time"

	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/db"
)

func run(ctx context.Context, args []string) error {
	if len(args) == 0 {
		return errors.New("specify prepare, backfill, verify, or import")
	}
	fs := flag.NewFlagSet(args[0], flag.ContinueOnError)
	database := fs.String("source-db", "", "explicit Mongo source database")
	freeze := fs.String("quiesced-until", "", "RFC3339 verified writer freeze deadline")
	if e := fs.Parse(args[1:]); e != nil || fs.NArg() != 0 {
		return errors.New("invalid migration arguments")
	}
	switch args[0] {
	case "prepare":
	case "backfill", "verify", "import":
		if *database == "" || *database == "admin" || *database == "local" || *database == "config" {
			return errors.New("valid source database required")
		}
	default:
		return errors.New("unknown migration operation")
	}
	var deadline time.Time
	if args[0] == "import" {
		var e error
		deadline, e = time.Parse(time.RFC3339, *freeze)
		now := time.Now()
		if e != nil || !deadline.After(now) || deadline.Sub(now) > 2*time.Hour {
			return errors.New("valid bounded writer freeze required")
		}
	}
	store, e := db.OpenPostgresConversationStore(ctx, os.Getenv("RAMJET_GPTCHAT_MIGRATION_PG_DSN"))
	if e != nil {
		return e
	}
	defer store.Close()
	if args[0] == "prepare" {
		return store.PrepareSchema(ctx)
	}
	uri := os.Getenv("RAMJET_GPTCHAT_MIGRATION_MONGO_URI")
	if uri == "" {
		return errors.New("Mongo migration settings missing")
	}
	cli, e := mongo.Connect(ctx, options.Client().ApplyURI(uri))
	if e != nil {
		return errors.New("cannot connect migration Mongo")
	}
	defer func() { _ = cli.Disconnect(context.Background()) }()
	col := cli.Database(*database).Collection("conservations")
	if args[0] == "backfill" {
		snapshot, e := db.BackfillConversations(ctx, col, store)
		if e != nil {
			return e
		}
		fmt.Printf("non-authoritative observed copy %d documents SHA256=%x\n", snapshot.Count, snapshot.SHA256)
		return nil
	}
	if args[0] == "import" {
		snap, e := db.ImportAndSealConversations(ctx, col, store, deadline)
		if e != nil {
			return e
		}
		fmt.Printf("verified %d documents SHA256=%x\n", snap.Count, snap.SHA256)
		return nil
	}
	source, target, e := db.ReconcileConversationSnapshots(ctx, col, store)
	fmt.Printf("source=%d SHA256=%x target=%d SHA256=%x\n", source.Count, source.SHA256, target.Count, target.SHA256)
	return e
}

func main() {
	root, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	ctx, cancel := context.WithTimeout(root, 2*time.Hour)
	defer cancel()
	if e := run(ctx, os.Args[1:]); e != nil {
		fmt.Fprintln(os.Stderr, e)
		os.Exit(1)
	}
}
