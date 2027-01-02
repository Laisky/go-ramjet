// Command jav-catalog-migration prepares, verifies and atomically imports
// the read-only catalog snapshot. Never mutates source or serving configuration.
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

	"github.com/Laisky/go-ramjet/internal/tasks/jav/model"
)

func run(ctx context.Context, args []string) error {
	if len(args) == 0 {
		return errors.New("specify prepare, verify or import")
	}
	fs := flag.NewFlagSet(args[0], flag.ContinueOnError)
	dbName := fs.String("source-db", "", "explicit legacy database")
	freeze := fs.String("quiesced-until", "", "verified writer freeze deadline")
	if e := fs.Parse(args[1:]); e != nil || fs.NArg() != 0 {
		return errors.New("invalid catalog migration arguments")
	}
	if args[0] != "prepare" && args[0] != "verify" && args[0] != "import" {
		return errors.New("unknown catalog migration operation")
	}
	if args[0] != "prepare" && (*dbName == "" || *dbName == "admin" || *dbName == "config" || *dbName == "local") {
		return errors.New("explicit source database required")
	}
	var deadline time.Time
	if args[0] == "import" {
		var e error
		deadline, e = time.Parse(time.RFC3339, *freeze)
		now := time.Now()
		if e != nil || !deadline.After(now) || deadline.Sub(now) > 2*time.Hour {
			return errors.New("bounded writer freeze required")
		}
	}
	store, e := model.OpenPostgresCatalog(ctx, os.Getenv("RAMJET_JAV_MIGRATION_PG_DSN"))
	if e != nil {
		return e
	}
	defer store.Close()
	if args[0] == "prepare" {
		return store.PrepareSchema(ctx)
	}
	uri := os.Getenv("RAMJET_JAV_MIGRATION_MONGO_URI")
	if uri == "" {
		return errors.New("catalog source settings missing")
	}
	client, e := mongo.Connect(ctx, options.Client().ApplyURI(uri))
	if e != nil {
		return errors.New("cannot connect catalog source")
	}
	defer func() { _ = client.Disconnect(context.Background()) }()
	db := client.Database(*dbName)
	if args[0] == "import" {
		snap, e := model.ImportCatalog(ctx, db, store, deadline)
		if e != nil {
			return e
		}
		fmt.Printf("verified %d records SHA256=%x\n", snap.Count, snap.SHA256)
		return nil
	}
	source, target, e := model.VerifyCatalog(ctx, db, store)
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
