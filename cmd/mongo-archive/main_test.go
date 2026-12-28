package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"filippo.io/age"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

func TestUploadIncompleteNeverSucceeds(t *testing.T) {
	for _, tc := range []struct {
		name string
		put  func(io.Reader) error
	}{
		{"reader fails", func(io.Reader) error { return errors.New("synthetic failure") }},
		{"reader returns success before EOF", func(io.Reader) error { return nil }},
		{"producer fails after partial", func(r io.Reader) error { _, e := io.Copy(io.Discard, r); return e }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), time.Second)
			defer cancel()
			e := upload(ctx, func(_ context.Context, w io.Writer) error {
				if _, e := w.Write([]byte("test")); e != nil {
					return e
				}
				return errors.New("synthetic dump failure")
			}, tc.put)
			if e == nil {
				t.Fatal("incomplete upload reported success")
			}
		})
	}
}

func TestArchiveAuthenticationAndGzip(t *testing.T) {
	var b bytes.Buffer
	recipient, _ := age.NewScryptRecipient("synthetic archive key")
	w, e := age.Encrypt(&b, recipient)
	if e != nil {
		t.Fatal(e)
	}
	gz := gzip.NewWriter(w)
	_, _ = gz.Write([]byte("synthetic archive"))
	if e = gz.Close(); e != nil {
		t.Fatal(e)
	}
	if e = w.Close(); e != nil {
		t.Fatal(e)
	}
	if e = verify(bytes.NewReader(b.Bytes()), "synthetic archive key"); e != nil {
		t.Fatal(e)
	}
	for _, tc := range []struct {
		data []byte
		key  string
	}{{b.Bytes(), "wrong key"}, {b.Bytes()[:b.Len()-1], "synthetic archive key"}} {
		if e = verify(bytes.NewReader(tc.data), tc.key); e == nil {
			t.Fatal("unauthentic archive accepted")
		}
	}
}

func TestNativeArchiveRestore(t *testing.T) {
	mongo, endpoint, owner := os.Getenv("MONGO_ARCHIVE_TEST_CONTAINER"), os.Getenv("MONGO_ARCHIVE_TEST_ENDPOINT"), os.Getenv("MONGO_ARCHIVE_TEST_OWNER")
	if mongo == "" || endpoint == "" || owner == "" {
		t.Skip("owned disposable native Mongo and MinIO fixture required")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Minute)
	defer cancel()
	b, e := exec.CommandContext(ctx, "docker", "inspect", "--format", "{{index .Config.Labels \"codex.owner\"}}", mongo).Output()
	if e != nil || strings.TrimSpace(string(b)) != owner {
		t.Fatal("fixture ownership mismatch")
	}
	old := command
	defer func() { command = old }()
	command = func(ctx context.Context, name string, args ...string) *exec.Cmd {
		return exec.CommandContext(ctx, "docker", append([]string{"exec", "-i", mongo, name}, args...)...)
	}
	cli, e := minio.New(endpoint, &minio.Options{Creds: credentials.NewStaticV4("fixtureaccess", "fixturesecret123", ""), Secure: false})
	if e != nil {
		t.Fatal(e)
	}
	bucket := "fixture-private"
	if e = cli.MakeBucket(ctx, bucket, minio.MakeBucketOptions{}); e != nil {
		t.Fatal(e)
	}
	key := "fixture.archive.gz.age"
	pass := "independent synthetic archive secret"
	e = upload(ctx, func(c context.Context, w io.Writer) error { return dump(c, "/tmp/source.yaml", "fixture", pass, w) }, func(r io.Reader) error {
		_, e := cli.PutObject(ctx, bucket, key, r, -1, minio.PutObjectOptions{ContentType: "application/octet-stream", PartSize: 64 << 20})
		return e
	})
	if e != nil {
		t.Fatal(e)
	}
	get := func() *minio.Object {
		obj, e := cli.GetObject(ctx, bucket, key, minio.GetObjectOptions{})
		if e != nil {
			t.Fatal(e)
		}
		return obj
	}
	obj := get()
	data, e := io.ReadAll(obj)
	_ = obj.Close()
	if e != nil {
		t.Fatal(e)
	}
	if !bytes.HasPrefix(data, []byte("age-encryption.org/v1\n")) || bytes.Contains(data, []byte("fixture_probe")) {
		t.Fatal("object is not encrypted-only")
	}
	anonymous, e := minio.New(endpoint, &minio.Options{Secure: false})
	if e != nil {
		t.Fatal(e)
	}
	if _, e = anonymous.StatObject(ctx, bucket, key, minio.StatObjectOptions{}); e == nil {
		t.Fatal("fixture object unexpectedly public")
	}
	if e = verify(bytes.NewReader(data), pass); e != nil {
		t.Fatal(e)
	}
	if e = restoreVerified(ctx, bytes.NewReader(data), pass, "/tmp/source.yaml", "fixture", "restore_fixture"); e != nil {
		t.Fatal(e)
	}
	// Query only synthetic fixture; never print database contents.
	b, e = exec.CommandContext(ctx, "docker", "exec", mongo, "mongosh", "--quiet", "--username", "fixture", "--password", "fixture-mongo-password", "--authenticationDatabase", "admin", "--eval", "db.getSiblingDB('restore_fixture').probe.countDocuments({})").Output()
	if e != nil || strings.TrimSpace(string(b)) != "2" {
		t.Fatal("restore row parity failed")
	}
	// A refused source login must not create a successful object.
	bad := "bad.archive.gz.age"
	e = upload(ctx, func(c context.Context, w io.Writer) error { return dump(c, "/tmp/bad.yaml", "fixture", pass, w) }, func(r io.Reader) error {
		_, e := cli.PutObject(ctx, bucket, bad, r, -1, minio.PutObjectOptions{PartSize: 64 << 20})
		return e
	})
	if e == nil {
		t.Fatal("invalid authentication uploaded a successful archive")
	}
	if _, e = cli.StatObject(ctx, bucket, bad, minio.StatObjectOptions{}); e == nil {
		t.Fatal("failed dump persisted completed object")
	}
	// Exercise the actual CLI parsing, bounded gate and immutable-object restore.
	oldClient := newArchiveClient
	defer func() { newArchiveClient = oldClient }()
	newArchiveClient = func(_, _, _ string) (*minio.Client, error) { return cli, nil }
	t.Setenv("MONGO_ARCHIVE_S3_ACCESS", "fixtureaccess")
	t.Setenv("MONGO_ARCHIVE_S3_SECRET", "fixturesecret123")
	dir := t.TempDir()
	keyPath := filepath.Join(dir, "key")
	sourcePath := filepath.Join(dir, "source")
	targetPath := filepath.Join(dir, "target")
	for path, content := range map[string]string{keyPath: pass, sourcePath: "synthetic", targetPath: "synthetic"} {
		if e = os.WriteFile(path, []byte(content), 0600); e != nil {
			t.Fatal(e)
		}
	}
	command = func(ctx context.Context, name string, args ...string) *exec.Cmd {
		args = append([]string(nil), args...)
		for i := 0; i+1 < len(args); i++ {
			if args[i] == "--config" {
				args[i+1] = "/tmp/source.yaml"
			}
		}
		return old(ctx, "docker", append([]string{"exec", "-i", mongo, name}, args...)...)
	}
	capture := func(args ...string) string {
		t.Helper()
		f, e := os.CreateTemp(dir, "receipt")
		if e != nil {
			t.Fatal(e)
		}
		previous := os.Stdout
		os.Stdout = f
		e = run(ctx, args)
		os.Stdout = previous
		_ = f.Close()
		if e != nil {
			t.Fatal(e)
		}
		b, e := os.ReadFile(f.Name())
		if e != nil {
			t.Fatal(e)
		}
		return strings.TrimSpace(string(b))
	}
	common := []string{"--endpoint", endpoint, "--bucket", bucket, "--key-file", keyPath}
	invalid := append([]string{"backup", "--db", "fixture", "--source-config", sourcePath, "--prefix", "cli"}, common...)
	if e = run(ctx, invalid); e == nil {
		t.Fatal("unconfirmed write quiescence accepted")
	}
	cliObject := capture(append([]string{"backup", "--db", "fixture", "--source-config", sourcePath, "--prefix", "cli", "--writes-quiesced", "--quiesced-until", time.Now().Add(time.Minute).UTC().Format(time.RFC3339)}, common...)...)
	capture(append([]string{"verify", "--object", cliObject}, common...)...)
	target := capture(append([]string{"restore", "--object", cliObject, "--db", "fixture", "--target-config", targetPath, "--isolated-target-confirmed"}, common...)...)
	if !strings.HasPrefix(target, "restore_") || !databaseName(target) {
		t.Fatal("unexpected generated recovery namespace")
	}
	b, e = exec.CommandContext(ctx, "docker", "exec", mongo, "mongosh", "--quiet", "--username", "fixture", "--password", "fixture-mongo-password", "--authenticationDatabase", "admin", "--eval", "db.getSiblingDB('"+target+"').probe.countDocuments({}) + \":\" + db.getSiblingDB('"+target+"').probe.getIndexes().filter(x => x.name === 'label_1' && x.unique).length").Output()
	if e != nil || strings.TrimSpace(string(b)) != "2:1" {
		t.Fatal("CLI restore row parity failed")
	}

}
