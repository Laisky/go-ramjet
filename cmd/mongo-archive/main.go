// Command mongo-archive creates encrypted, explicitly quiesced Mongo migration
// archives and restores verified archives into fresh recovery namespaces.
package main

import (
	"compress/gzip"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"path"
	"strings"
	"syscall"
	"time"

	"filippo.io/age"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

var command = exec.CommandContext
var newArchiveClient = func(endpoint, access, secret string) (*minio.Client, error) {
	return minio.New(endpoint, &minio.Options{Creds: credentials.NewStaticV4(access, secret, ""), Secure: true})
}

func secretFile(path string) (string, error) {
	f, e := os.Open(path)
	if e != nil {
		return "", errors.New("cannot open encryption key file")
	}
	defer f.Close()
	st, e := f.Stat()
	if e != nil || !st.Mode().IsRegular() || st.Mode().Perm()&0077 != 0 {
		return "", errors.New("key must be a private regular file")
	}
	b, e := io.ReadAll(io.LimitReader(f, 4097))
	s := strings.TrimSuffix(strings.TrimSuffix(string(b), "\n"), "\r")
	if e != nil || len(b) > 4096 || strings.TrimSpace(s) == "" {
		return "", errors.New("invalid encryption key")
	}
	return s, nil
}

func databaseName(s string) bool {
	if s == "" || len(s) > 55 {
		return false
	}
	for _, c := range s {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '_' || c == '-') {
			return false
		}
	}
	return s != "admin" && s != "config" && s != "local"
}

func dump(ctx context.Context, config, db, key string, w io.Writer) error {
	recipient, e := age.NewScryptRecipient(key)
	if e != nil {
		return errors.New("invalid encryption key")
	}
	encrypted, e := age.Encrypt(w, recipient)
	if e != nil {
		return errors.New("cannot initialize encryption")
	}
	cmd := command(ctx, "mongodump", "--config", config, "--db", db, "--archive", "--gzip")
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "LANG=C.UTF-8"}
	cmd.Stdout = encrypted
	cmd.Stderr = io.Discard
	// Run always waits; a failure deliberately leaves the age stream unfinalized.
	if e = cmd.Run(); e != nil {
		return errors.New("Mongo dump failed")
	}
	if e = encrypted.Close(); e != nil {
		return errors.New("archive finalization failed")
	}
	return nil
}

func verify(r io.Reader, key string) error {
	id, e := age.NewScryptIdentity(key)
	if e != nil {
		return errors.New("invalid archive key")
	}
	decrypted, e := age.Decrypt(r, id)
	if e != nil {
		return errors.New("archive authentication failed")
	}
	gz, e := gzip.NewReader(decrypted)
	if e != nil {
		return errors.New("invalid gzip archive")
	}
	_, e = io.Copy(io.Discard, gz)
	if e != nil {
		return errors.New("archive integrity failed")
	}
	if e = gz.Close(); e != nil {
		return errors.New("gzip close failed")
	}
	if _, e = io.Copy(io.Discard, decrypted); e != nil {
		return errors.New("archive authentication failed")
	}
	return nil
}

// restoreVerified requires a previously verified immutable object and only
// writes to a new generated recovery namespace; no drop/overwrite option.
func restoreVerified(ctx context.Context, r io.Reader, key, config, db, target string) error {
	id, e := age.NewScryptIdentity(key)
	if e != nil {
		return errors.New("invalid archive key")
	}
	decrypted, e := age.Decrypt(r, id)
	if e != nil {
		return errors.New("archive authentication failed")
	}
	cmd := command(ctx, "mongorestore", "--config", config, "--archive", "--gzip", "--stopOnError",
		"--nsInclude", db+".*", "--nsFrom", db+".*", "--nsTo", target+".*")
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "LANG=C.UTF-8"}
	cmd.Stdin = decrypted
	cmd.Stdout = io.Discard
	cmd.Stderr = io.Discard
	if e = cmd.Run(); e != nil {
		return errors.New("isolated Mongo restore failed")
	}
	if _, e = io.Copy(io.Discard, decrypted); e != nil {
		return errors.New("archive authentication failed")
	}
	return nil
}

// upload does not allow success following an incomplete dump, even if a
// broken uploader returns early. It closes both pipe ends and reaps producer.
func upload(ctx context.Context, produce func(context.Context, io.Writer) error, put func(io.Reader) error) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	r, w := io.Pipe()
	defer r.Close()
	stop := context.AfterFunc(ctx, func() { _ = w.CloseWithError(ctx.Err()); _ = r.CloseWithError(ctx.Err()) })
	defer stop()
	done := make(chan error, 1)
	go func() { e := produce(ctx, w); _ = w.CloseWithError(e); done <- e }()
	putErr := put(r)
	_ = r.CloseWithError(errors.New("upload returned"))
	cancel()
	dumpErr := <-done
	return errors.Join(putErr, dumpErr)
}

func run(ctx context.Context, args []string) error {
	if len(args) == 0 {
		return errors.New("specify backup, verify, or restore")
	}
	fs := flag.NewFlagSet(args[0], flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	db := fs.String("db", "", "source database")
	config := fs.String("source-config", "", "private mongodump YAML config")
	keyFile := fs.String("key-file", "", "private age passphrase file")
	endpoint := fs.String("endpoint", "", "S3 host:port (TLS)")
	bucket := fs.String("bucket", "", "private bucket")
	prefix := fs.String("prefix", "", "backup prefix")
	object := fs.String("object", "", "existing encrypted object")
	targetConfig := fs.String("target-config", "", "private mongorestore config for disposable server")
	isolated := fs.Bool("isolated-target-confirmed", false, "confirm target is a disposable isolated recovery server")
	quiescedUntil := fs.String("quiesced-until", "", "RFC3339 expiry of independently verified writer freeze")
	quiesced := fs.Bool("writes-quiesced", false, "confirm writers are quiesced for consistent standalone archive")
	if e := fs.Parse(args[1:]); e != nil || fs.NArg() != 0 {
		return errors.New("invalid archive arguments")
	}
	if *endpoint == "" || *bucket == "" || *keyFile == "" {
		return errors.New("endpoint, bucket and key-file required")
	}
	if args[0] == "backup" {
		until, e := time.Parse(time.RFC3339, *quiescedUntil)
		now := time.Now()
		if !*quiesced || e != nil || !until.After(now) || until.Sub(now) > 2*time.Hour || !databaseName(*db) || *config == "" || *prefix == "" || *object != "" {
			return errors.New("backup requires valid database, private config, prefix and verified bounded quiescence")
		}
		bounded, cancel := context.WithDeadline(ctx, until)
		defer cancel()
		ctx = bounded
	} else if args[0] == "verify" || args[0] == "restore" {
		if !strings.HasSuffix(*object, ".archive.gz.age") {
			return errors.New("encrypted archive object required")
		}
		if args[0] == "restore" && (!*isolated || !databaseName(*db) || *targetConfig == "" || *targetConfig == *config || !strings.HasPrefix(path.Base(*object), *db+"-")) {
			return errors.New("restore requires explicit isolated target and valid source database")
		}
	} else {
		return errors.New("unknown archive operation")
	}
	key, e := secretFile(*keyFile)
	if e != nil {
		return e
	}
	access, secret := os.Getenv("MONGO_ARCHIVE_S3_ACCESS"), os.Getenv("MONGO_ARCHIVE_S3_SECRET")
	if access == "" || secret == "" {
		return errors.New("S3 credentials unavailable")
	}
	client, e := newArchiveClient(*endpoint, access, secret)
	if e != nil {
		return errors.New("invalid S3 endpoint")
	}
	switch args[0] {
	case "backup":
		if !*quiesced || !databaseName(*db) || *config == "" || *prefix == "" || *object != "" {
			return errors.New("backup requires valid database, private config, prefix and explicit quiescence")
		}
		st, e := os.Stat(*config)
		if e != nil || !st.Mode().IsRegular() || st.Mode().Perm()&0077 != 0 {
			return errors.New("source configuration must be a private regular file")
		}
		suffix := make([]byte, 16)
		if _, e = rand.Read(suffix); e != nil {
			return errors.New("cannot generate unique archive name")
		}
		name := strings.TrimRight(*prefix, "/") + "/" + *db + "-" + time.Now().UTC().Format("20060102T150405Z") + "-" + hex.EncodeToString(suffix) + ".archive.gz.age"
		e = upload(ctx, func(c context.Context, w io.Writer) error { return dump(c, *config, *db, key, w) }, func(r io.Reader) error {
			_, e := client.PutObject(ctx, *bucket, name, r, -1, minio.PutObjectOptions{ContentType: "application/octet-stream", PartSize: 64 << 20})
			if e != nil {
				return errors.New("encrypted object upload failed")
			}
			return nil
		})
		if e != nil {
			return e
		}
		fmt.Println(name)
		return nil
	case "verify", "restore":
		if !strings.HasSuffix(*object, ".archive.gz.age") {
			return errors.New("encrypted archive object required")
		}
		obj, e := client.GetObject(ctx, *bucket, *object, minio.GetObjectOptions{})
		if e != nil {
			return errors.New("cannot open encrypted archive")
		}
		defer obj.Close()
		info, e := obj.Stat()
		if e != nil {
			return errors.New("cannot inspect encrypted object")
		}
		if e = verify(obj, key); e != nil {
			return e
		}
		if args[0] == "verify" {
			return nil
		}
		if !*isolated || !databaseName(*db) || *targetConfig == "" || *targetConfig == *config {
			return errors.New("restore requires explicit isolated target and valid source database")
		}
		st, e := os.Stat(*targetConfig)
		if e != nil || !st.Mode().IsRegular() || st.Mode().Perm()&0077 != 0 {
			return errors.New("target configuration must be private regular file")
		}
		suffix := make([]byte, 16)
		if _, e = rand.Read(suffix); e != nil {
			return errors.New("cannot generate fresh recovery namespace")
		}
		target := "restore_" + hex.EncodeToString(suffix)
		opts := minio.GetObjectOptions{VersionID: info.VersionID}
		if info.ETag == "" {
			return errors.New("cannot pin verified object")
		}
		if e = opts.SetMatchETag(info.ETag); e != nil {
			return errors.New("cannot pin verified object")
		}
		pinned, e := client.GetObject(ctx, *bucket, *object, opts)
		if e != nil {
			return errors.New("cannot open pinned encrypted object")
		}
		defer pinned.Close()
		if e = restoreVerified(ctx, pinned, key, *targetConfig, *db, target); e != nil {
			return e
		}
		fmt.Println(target)
		return nil
	default:
		return errors.New("unknown archive operation")
	}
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
