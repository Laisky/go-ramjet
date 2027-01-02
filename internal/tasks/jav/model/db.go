package model

import (
	"context"
	"time"

	"github.com/Laisky/errors/v2"
	gconfig "github.com/Laisky/go-config/v2"
	"github.com/Laisky/laisky-blog-graphql/library/db/mongo"
	mongosdk "go.mongodb.org/mongo-driver/mongo"
)

var (
	javDB mongo.DB
)

// SetupDB setup db
func SetupDB(ctx context.Context) (err error) {
	switch gconfig.S.GetString("db.jav.backend") {
	case "", "mongo":
		if postgresCatalog != nil {
			return errors.New("catalog backend change requires restart")
		}
	case "postgres":
		bounded, cancel := context.WithTimeout(ctx, 15*time.Second)
		defer cancel()
		dsn, e := configuredCatalogDSN()
		if e != nil {
			return e
		}
		store, e := OpenPostgresCatalog(bounded, dsn)
		if e != nil {
			return e
		}
		if e = store.CheckSeal(bounded, gconfig.S.GetString("db.jav.db")); e != nil {
			store.Close()
			return e
		}
		postgresCatalog = store
		return nil
	default:
		return errors.New("unknown catalog database backend")
	}

	javDB, err = mongo.NewDB(ctx, mongo.DialInfo{
		Addr:   gconfig.S.GetString("db.jav.addr"),
		DBName: gconfig.S.GetString("db.jav.db"),
		User:   gconfig.S.GetString("db.jav.user"),
		Pwd:    gconfig.S.GetString("db.jav.passwd"),
	})
	if err != nil {
		return errors.Wrap(err, "new db")
	}

	return nil
}

// SetDB installs db as the package-level jav database handle.
//
// SetupDB is the normal way to connect; SetDB lets callers (and tests that use
// a mock deployment) provide an already constructed handle.
//
// Parameters:
//   - db: the database handle every Get*Col accessor resolves collections from.
func SetDB(db mongo.DB) {
	javDB = db
	postgresCatalog = nil
}

// GetDB get db
func GetDB() mongo.DB {
	return javDB
}

// GetColActress get actress collection
func GetColActress() *mongosdk.Collection {
	return GetDB().GetCol("actress")
}

// GetColMovie get movie collection
func GetColMovie() *mongosdk.Collection {
	return GetDB().GetCol("movies")
}

// GetColFulltext get fulltext collection
func GetColFulltext() *mongosdk.Collection {
	return GetDB().GetCol("fulltext")
}
