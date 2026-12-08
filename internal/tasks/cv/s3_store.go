package cv

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"path"
	"sort"
	"strings"
	"time"

	"github.com/Laisky/errors/v2"
	"github.com/Laisky/zap"
	"github.com/minio/minio-go/v7"

	ramjetlog "github.com/Laisky/go-ramjet/library/log"
)

// S3Client defines the minimal S3 client behavior used by CV storage.
type S3Client interface {
	GetObject(ctx context.Context, bucketName, objectName string, opts minio.GetObjectOptions) (io.ReadCloser, error)
	PutObject(ctx context.Context, bucketName, objectName string, reader io.Reader, objectSize int64, opts minio.PutObjectOptions) (minio.UploadInfo, error)
	StatObject(ctx context.Context, bucketName, objectName string, opts minio.StatObjectOptions) (minio.ObjectInfo, error)
	RemoveObject(ctx context.Context, bucketName, objectName string, opts minio.RemoveObjectOptions) error
	ListObjects(ctx context.Context, bucketName string, opts minio.ListObjectsOptions) <-chan minio.ObjectInfo
}

// S3ContentStore persists CV content in an S3-compatible object store.
type S3ContentStore struct {
	client         S3Client
	bucket         string
	contentKey     string
	defaultContent string
}

// S3PDFStore streams the CV PDF from an S3-compatible object store.
type S3PDFStore struct {
	client S3Client
	bucket string
	key    string
}

// minioClientAdapter adapts a minio client to the S3Client interface.
type minioClientAdapter struct {
	client *minio.Client
}

// NewMinioClientAdapter wraps a minio client with the S3Client interface.
func NewMinioClientAdapter(client *minio.Client) S3Client {
	return &minioClientAdapter{client: client}
}

// GetObject returns a reader for the requested S3 object.
func (m *minioClientAdapter) GetObject(ctx context.Context, bucketName, objectName string, opts minio.GetObjectOptions) (io.ReadCloser, error) {
	obj, err := m.client.GetObject(ctx, bucketName, objectName, opts)
	if err != nil {
		return nil, err
	}
	return obj, nil
}

// PutObject uploads an object to the S3 bucket.
func (m *minioClientAdapter) PutObject(ctx context.Context, bucketName, objectName string, reader io.Reader, objectSize int64, opts minio.PutObjectOptions) (minio.UploadInfo, error) {
	return m.client.PutObject(ctx, bucketName, objectName, reader, objectSize, opts)
}

// StatObject retrieves metadata for the requested S3 object.
func (m *minioClientAdapter) StatObject(ctx context.Context, bucketName, objectName string, opts minio.StatObjectOptions) (minio.ObjectInfo, error) {
	return m.client.StatObject(ctx, bucketName, objectName, opts)
}

// RemoveObject removes an object (or a specific version) from the S3 bucket.
func (m *minioClientAdapter) RemoveObject(ctx context.Context, bucketName, objectName string, opts minio.RemoveObjectOptions) error {
	return m.client.RemoveObject(ctx, bucketName, objectName, opts)
}

// ListObjects returns a channel of object info records for the provided bucket and options.
func (m *minioClientAdapter) ListObjects(ctx context.Context, bucketName string, opts minio.ListObjectsOptions) <-chan minio.ObjectInfo {
	return m.client.ListObjects(ctx, bucketName, opts)
}

// NewS3ContentStore creates a content store backed by S3.
// It returns an error if required configuration is missing.
func NewS3ContentStore(client S3Client, bucket string, contentKey string, defaultContent string) (*S3ContentStore, error) {
	if client == nil {
		return nil, errors.WithStack(errors.New("s3 client is nil"))
	}
	if strings.TrimSpace(bucket) == "" {
		return nil, errors.WithStack(errors.New("s3 bucket is empty"))
	}
	if strings.TrimSpace(contentKey) == "" {
		return nil, errors.WithStack(errors.New("s3 content key is empty"))
	}

	return &S3ContentStore{
		client:         client,
		bucket:         bucket,
		contentKey:     contentKey,
		defaultContent: defaultContent,
	}, nil
}

// NewS3PDFStore creates a PDF store backed by S3.
// It returns an error if required configuration is missing.
func NewS3PDFStore(client S3Client, bucket string, key string) (*S3PDFStore, error) {
	if client == nil {
		return nil, errors.WithStack(errors.New("s3 client is nil"))
	}
	if strings.TrimSpace(bucket) == "" {
		return nil, errors.WithStack(errors.New("s3 bucket is empty"))
	}
	if strings.TrimSpace(key) == "" {
		return nil, errors.WithStack(errors.New("s3 pdf key is empty"))
	}

	return &S3PDFStore{
		client: client,
		bucket: bucket,
		key:    key,
	}, nil
}

// Load fetches CV content from S3, returning defaults when the object is missing.
func (s *S3ContentStore) Load(ctx context.Context) (payload ContentPayload, err error) {
	if err = ctx.Err(); err != nil {
		return ContentPayload{}, errors.Wrap(err, "context done")
	}

	info, statErr := s.client.StatObject(ctx, s.bucket, s.contentKey, minio.StatObjectOptions{})
	if statErr != nil {
		if isS3NoSuchKey(statErr) {
			return ContentPayload{
				Content:   s.defaultContent,
				UpdatedAt: nil,
				IsDefault: true,
			}, nil
		}
		return ContentPayload{}, errors.Wrap(statErr, "stat s3 content")
	}

	reader, err := s.client.GetObject(ctx, s.bucket, s.contentKey, minio.GetObjectOptions{})
	if err != nil {
		return ContentPayload{}, errors.Wrap(err, "get s3 content")
	}
	defer func() {
		if cerr := reader.Close(); cerr != nil && err == nil {
			err = errors.Wrap(cerr, "close s3 content reader")
		}
	}()

	body, err := io.ReadAll(reader)
	if err != nil {
		return ContentPayload{}, errors.Wrap(err, "read s3 content")
	}

	updatedAt := info.LastModified.UTC()
	return ContentPayload{
		Content:   string(body),
		UpdatedAt: &updatedAt,
		IsDefault: false,
	}, nil
}

// Save writes CV content to S3 and returns the updated metadata.
// It takes a context and content string, and returns the stored payload or an error.
func (s *S3ContentStore) Save(ctx context.Context, content string) (ContentPayload, error) {
	if err := ctx.Err(); err != nil {
		return ContentPayload{}, errors.Wrap(err, "context done")
	}

	payload := []byte(content)
	logger := ramjetlog.GetLogger(ctx)

	// removed, err := s.deleteContentNonCurrentVersions(ctx)
	// if err != nil {
	// 	return ContentPayload{}, errors.Wrap(err, "delete content non-current versions")
	// }
	// logger.Debug("cv content non-current versions cleaned",
	// 	zap.String("bucket", s.bucket),
	// 	zap.String("key", s.contentKey),
	// 	zap.Int("removed", removed))

	putErr := s.putContentObject(ctx, payload)
	if putErr != nil {
		if !isVersionLimitErr(putErr) {
			return ContentPayload{}, errors.Wrap(putErr, "put s3 content")
		}

		logger.Debug("cv content version limit reached, cleaning all versions",
			zap.String("bucket", s.bucket),
			zap.String("key", s.contentKey),
			zap.Int("bytes", len(payload)))

		removed, err := s.deleteContentNonCurrentVersions(ctx)
		if err != nil {
			return ContentPayload{}, errors.Wrap(err, "delete content versions")
		}

		logger.Debug("cv content versions cleaned",
			zap.String("bucket", s.bucket),
			zap.String("key", s.contentKey),
			zap.Int("removed", removed))

		putErr = s.putContentObject(ctx, payload)
		if putErr != nil {
			return ContentPayload{}, errors.Wrap(putErr, "put s3 content after deleting versions")
		}
	}

	if err := s.pruneContentHistory(ctx, cvContentHistoryLimit); err != nil {
		logger.Warn("cv content history prune failed",
			zap.String("bucket", s.bucket),
			zap.String("key", s.contentKey),
			zap.Int("limit", cvContentHistoryLimit),
			zap.Error(err))
	}

	updatedAt := time.Now().UTC()
	return ContentPayload{
		Content:   content,
		UpdatedAt: &updatedAt,
		IsDefault: false,
	}, nil
}

// ListHistory returns the most recent persisted CV content revisions from S3.
func (s *S3ContentStore) ListHistory(ctx context.Context, limit int) ([]ContentHistoryEntry, error) {
	if err := ctx.Err(); err != nil {
		return nil, errors.Wrap(err, "context done")
	}
	if limit <= 0 {
		return []ContentHistoryEntry{}, nil
	}

	versions, err := s.listContentVersionObjects(ctx)
	if err != nil {
		return nil, errors.Wrap(err, "list content versions")
	}

	entries := make([]ContentHistoryEntry, 0, len(versions)+1)
	hasLatest := false
	for _, obj := range versions {
		versionID := strings.TrimSpace(obj.VersionID)
		if versionID == "" && !obj.IsLatest {
			continue
		}

		entry := ContentHistoryEntry{
			VersionID: versionID,
			UpdatedAt: obj.LastModified.UTC(),
			IsLatest:  obj.IsLatest,
		}
		if entry.IsLatest {
			hasLatest = true
		}
		entries = append(entries, entry)
	}

	if !hasLatest {
		payload, err := s.Load(ctx)
		if err != nil {
			return nil, errors.Wrap(err, "load current content for history fallback")
		}
		if !payload.IsDefault && payload.UpdatedAt != nil {
			entries = append(entries, ContentHistoryEntry{
				UpdatedAt: payload.UpdatedAt.UTC(),
				IsLatest:  true,
			})
		}
	}

	sort.Slice(entries, func(i int, j int) bool {
		if entries[i].UpdatedAt.Equal(entries[j].UpdatedAt) {
			if entries[i].IsLatest != entries[j].IsLatest {
				return entries[i].IsLatest
			}
			return entries[i].VersionID > entries[j].VersionID
		}
		return entries[i].UpdatedAt.After(entries[j].UpdatedAt)
	})

	if len(entries) > limit {
		entries = entries[:limit]
	}

	return entries, nil
}

// LoadVersion loads one persisted CV content revision from S3 by version identifier.
func (s *S3ContentStore) LoadVersion(ctx context.Context, versionID string) (ContentPayload, error) {
	if err := ctx.Err(); err != nil {
		return ContentPayload{}, errors.Wrap(err, "context done")
	}

	trimmedVersionID := strings.TrimSpace(versionID)
	if trimmedVersionID == "" {
		return s.Load(ctx)
	}

	reader, err := s.client.GetObject(ctx, s.bucket, s.contentKey, minio.GetObjectOptions{VersionID: trimmedVersionID})
	if err != nil {
		if isS3NoSuchVersion(err) || isS3NoSuchKey(err) {
			return ContentPayload{}, errors.WithStack(ErrContentVersionNotFound)
		}
		return ContentPayload{}, errors.Wrap(err, "get s3 content version")
	}
	defer func() {
		if cerr := reader.Close(); cerr != nil {
			ramjetlog.GetLogger(ctx).Warn("close cv content version reader", zap.Error(cerr))
		}
	}()

	body, err := io.ReadAll(reader)
	if err != nil {
		return ContentPayload{}, errors.Wrap(err, "read s3 content version")
	}

	return ContentPayload{
		Content:   string(body),
		IsDefault: false,
	}, nil
}

// listContentVersionObjects lists all S3 object versions for the configured CV content key.
func (s *S3ContentStore) listContentVersionObjects(ctx context.Context) ([]minio.ObjectInfo, error) {
	if err := ctx.Err(); err != nil {
		return nil, errors.Wrap(err, "context done")
	}

	versions := make([]minio.ObjectInfo, 0, cvContentHistoryLimit)
	for obj := range s.client.ListObjects(ctx, s.bucket, minio.ListObjectsOptions{
		Prefix:       s.contentKey,
		Recursive:    true,
		WithVersions: true,
	}) {
		if obj.Err != nil {
			return nil, errors.Wrap(obj.Err, "list content versions")
		}
		if obj.Key != s.contentKey {
			continue
		}
		versions = append(versions, obj)
	}

	return versions, nil
}

// pruneContentHistory removes persisted CV content revisions older than the configured history limit.
func (s *S3ContentStore) pruneContentHistory(ctx context.Context, limit int) error {
	if err := ctx.Err(); err != nil {
		return errors.Wrap(err, "context done")
	}
	if limit <= 0 {
		return nil
	}

	versions, err := s.listContentVersionObjects(ctx)
	if err != nil {
		return errors.Wrap(err, "list content history")
	}

	removable := make([]minio.ObjectInfo, 0, len(versions))
	for _, obj := range versions {
		if strings.TrimSpace(obj.VersionID) == "" {
			continue
		}
		removable = append(removable, obj)
	}

	sort.Slice(removable, func(i int, j int) bool {
		if removable[i].LastModified.Equal(removable[j].LastModified) {
			if removable[i].IsLatest != removable[j].IsLatest {
				return removable[i].IsLatest
			}
			return removable[i].VersionID > removable[j].VersionID
		}
		return removable[i].LastModified.After(removable[j].LastModified)
	})

	if len(removable) <= limit {
		return nil
	}

	for _, obj := range removable[limit:] {
		if err := s.client.RemoveObject(ctx, s.bucket, s.contentKey, minio.RemoveObjectOptions{VersionID: obj.VersionID}); err != nil {
			return errors.Wrap(err, "remove stale content version")
		}
	}

	return nil
}

// putContentObject uploads the markdown payload to S3.
// It takes a context and payload bytes, and returns an error if the upload fails.
func (s *S3ContentStore) putContentObject(ctx context.Context, payload []byte) error {
	_, err := s.client.PutObject(ctx,
		s.bucket,
		s.contentKey,
		bytes.NewReader(payload),
		int64(len(payload)),
		minio.PutObjectOptions{ContentType: "text/markdown; charset=utf-8"},
	)
	if err != nil {
		return err
	}

	return nil
}

// Open opens the CV PDF object from S3.
func (s *S3PDFStore) Open(ctx context.Context) (io.ReadCloser, int64, error) {
	if err := ctx.Err(); err != nil {
		return nil, 0, errors.Wrap(err, "context done")
	}

	logger := ramjetlog.GetLogger(ctx)
	info, statErr := s.client.StatObject(ctx, s.bucket, s.key, minio.StatObjectOptions{})
	if statErr != nil {
		if isS3NoSuchKey(statErr) {
			logger.Debug("cv pdf stat object not found",
				zap.String("bucket", s.bucket),
				zap.String("key", s.key))
			return nil, 0, errors.WithStack(ErrObjectNotFound)
		}
		if isS3AccessDenied(statErr) {
			logger.Debug("cv pdf stat access denied, fallback to get object",
				zap.String("bucket", s.bucket),
				zap.String("key", s.key),
				zap.Error(statErr))
			return s.openAfterStatAccessDenied(ctx, statErr)
		}
		return nil, 0, errors.Wrap(statErr, "stat s3 pdf")
	}

	reader, err := s.client.GetObject(ctx, s.bucket, s.key, minio.GetObjectOptions{})
	if err != nil {
		if isS3NoSuchKey(err) {
			return nil, 0, errors.WithStack(ErrObjectNotFound)
		}
		return nil, 0, errors.Wrap(err, "get s3 pdf")
	}

	return reader, info.Size, nil
}

// openAfterStatAccessDenied retries opening the PDF object when stat is denied.
// It takes a context and the original stat error, and returns a reader, object size, and an error.
func (s *S3PDFStore) openAfterStatAccessDenied(ctx context.Context, statErr error) (io.ReadCloser, int64, error) {
	reader, err := s.client.GetObject(ctx, s.bucket, s.key, minio.GetObjectOptions{})
	if err != nil {
		if isS3NoSuchKey(err) || isS3AccessDenied(err) {
			return nil, 0, errors.WithStack(ErrObjectNotFound)
		}
		return nil, 0, errors.Wrapf(err, "get s3 pdf after stat denied: %v", statErr)
	}

	// The object is readable but stat was denied, so stream with unknown length.
	return reader, -1, nil
}

// Save uploads the CV PDF to S3.
func (s *S3PDFStore) Save(ctx context.Context, payload []byte) error {
	if err := ctx.Err(); err != nil {
		return errors.Wrap(err, "context done")
	}
	if len(payload) == 0 {
		return errors.WithStack(errors.New("pdf payload is empty"))
	}

	logger := ramjetlog.GetLogger(ctx)

	removed, err := s.deletePDFNonCurrentVersions(ctx)
	if err != nil {
		return errors.Wrap(err, "delete pdf non-current versions")
	}
	logger.Debug("cv pdf non-current versions cleaned",
		zap.String("bucket", s.bucket),
		zap.String("key", s.key),
		zap.Int("removed", removed))

	putErr := s.putPDFObject(ctx, payload)
	if putErr == nil {
		return nil
	}
	if !isVersionLimitErr(putErr) {
		return errors.Wrap(putErr, "put s3 pdf")
	}

	logger.Debug("cv pdf version limit reached, cleaning all versions",
		zap.String("bucket", s.bucket),
		zap.String("key", s.key),
		zap.Int("bytes", len(payload)))

	if err := s.deletePDFVersions(ctx); err != nil {
		return errors.Wrap(err, "delete pdf versions")
	}

	putErr = s.putPDFObject(ctx, payload)
	if putErr != nil {
		return errors.Wrap(putErr, "put s3 pdf after deleting versions")
	}

	return nil
}

// putPDFObject uploads the PDF payload to S3.
// It takes a context and payload bytes and returns an error if the upload fails.
func (s *S3PDFStore) putPDFObject(ctx context.Context, payload []byte) error {
	_, err := s.client.PutObject(ctx,
		s.bucket,
		s.key,
		bytes.NewReader(payload),
		int64(len(payload)),
		minio.PutObjectOptions{
			ContentType:  "application/pdf",
			CacheControl: cvPDFCacheControl,
		},
	)
	if err != nil {
		return err
	}

	return nil
}

// deleteContentVersions removes all known versions for the content object when versioning is enabled.
// It takes a context and returns the number of deleted versions and an error if cleanup fails.
func (s *S3ContentStore) deleteContentVersions(ctx context.Context) (int, error) {
	if err := ctx.Err(); err != nil {
		return 0, errors.Wrap(err, "context done")
	}
	if s.client == nil {
		return 0, errors.WithStack(errors.New("s3 client is nil"))
	}

	opts := minio.ListObjectsOptions{
		Prefix:       s.contentKey,
		Recursive:    true,
		WithVersions: true,
	}

	removed := 0
	for obj := range s.client.ListObjects(ctx, s.bucket, opts) {
		if obj.Err != nil {
			return removed, errors.Wrap(obj.Err, "list content versions")
		}
		if obj.Key != s.contentKey {
			continue
		}
		if strings.TrimSpace(obj.VersionID) == "" {
			continue
		}
		if err := s.client.RemoveObject(ctx, s.bucket, s.contentKey, minio.RemoveObjectOptions{VersionID: obj.VersionID}); err != nil {
			return removed, errors.Wrap(err, "remove content version")
		}
		removed++
	}

	return removed, nil
}

// deleteContentNonCurrentVersions removes non-current versions for the content object.
// It takes a context and returns the number of deleted versions and an error if cleanup fails.
func (s *S3ContentStore) deleteContentNonCurrentVersions(ctx context.Context) (int, error) {
	if err := ctx.Err(); err != nil {
		return 0, errors.Wrap(err, "context done")
	}
	if s.client == nil {
		return 0, errors.WithStack(errors.New("s3 client is nil"))
	}

	opts := minio.ListObjectsOptions{
		Prefix:       s.contentKey,
		Recursive:    true,
		WithVersions: true,
	}

	removed := 0
	for obj := range s.client.ListObjects(ctx, s.bucket, opts) {
		if obj.Err != nil {
			return removed, errors.Wrap(obj.Err, "list content non-current versions")
		}
		if obj.Key != s.contentKey {
			continue
		}
		if strings.TrimSpace(obj.VersionID) == "" || obj.IsLatest {
			continue
		}
		if err := s.client.RemoveObject(ctx, s.bucket, s.contentKey, minio.RemoveObjectOptions{VersionID: obj.VersionID}); err != nil {
			return removed, errors.Wrap(err, "remove content non-current version")
		}
		removed++
	}

	return removed, nil
}

// deletePDFVersions removes all known versions for the PDF object when versioning is enabled.
// It takes a context and returns an error when the cleanup fails.
func (s *S3PDFStore) deletePDFVersions(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return errors.Wrap(err, "context done")
	}
	if s.client == nil {
		return errors.WithStack(errors.New("s3 client is nil"))
	}

	opts := minio.ListObjectsOptions{
		Prefix:       s.key,
		Recursive:    true,
		WithVersions: true,
	}

	for obj := range s.client.ListObjects(ctx, s.bucket, opts) {
		if obj.Err != nil {
			return errors.Wrap(obj.Err, "list pdf versions")
		}
		if obj.Key != s.key {
			continue
		}
		if strings.TrimSpace(obj.VersionID) == "" {
			continue
		}
		if err := s.client.RemoveObject(ctx, s.bucket, s.key, minio.RemoveObjectOptions{VersionID: obj.VersionID}); err != nil {
			return errors.Wrap(err, "remove pdf version")
		}
	}

	return nil
}

// deletePDFNonCurrentVersions removes non-current versions for the PDF object when versioning is enabled.
// It takes a context and returns the number of deleted versions and an error if the cleanup fails.
func (s *S3PDFStore) deletePDFNonCurrentVersions(ctx context.Context) (int, error) {
	if err := ctx.Err(); err != nil {
		return 0, errors.Wrap(err, "context done")
	}
	if s.client == nil {
		return 0, errors.WithStack(errors.New("s3 client is nil"))
	}

	opts := minio.ListObjectsOptions{
		Prefix:       s.key,
		Recursive:    true,
		WithVersions: true,
	}

	removed := 0
	for obj := range s.client.ListObjects(ctx, s.bucket, opts) {
		if obj.Err != nil {
			return removed, errors.Wrap(obj.Err, "list pdf non-current versions")
		}
		if obj.Key != s.key {
			continue
		}
		if strings.TrimSpace(obj.VersionID) == "" || obj.IsLatest {
			continue
		}
		if err := s.client.RemoveObject(ctx, s.bucket, s.key, minio.RemoveObjectOptions{VersionID: obj.VersionID}); err != nil {
			return removed, errors.Wrap(err, "remove pdf non-current version")
		}
		removed++
	}

	return removed, nil
}

// isVersionLimitErr reports whether err is related to exceeding object version limits.
// It takes an error and returns true when the error indicates a version limit issue.
func isVersionLimitErr(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "limit on the number of versions")
}

// ErrObjectNotFound indicates an expected object is missing.
var ErrObjectNotFound = errors.New("object not found")

// isS3NoSuchKey checks whether an error represents a missing S3 object.
func isS3NoSuchKey(err error) bool {
	if err == nil {
		return false
	}

	var resp minio.ErrorResponse
	if errors.As(err, &resp) {
		if resp.Code == "NoSuchKey" || resp.StatusCode == http.StatusNotFound {
			return true
		}
		msg := strings.ToLower(resp.Message)
		if strings.Contains(msg, "does not exist") || strings.Contains(msg, "no such key") {
			return true
		}
	}

	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "does not exist") || strings.Contains(msg, "no such key")
}

// isS3NoSuchVersion checks whether an error represents a missing S3 object version.
func isS3NoSuchVersion(err error) bool {
	if err == nil {
		return false
	}

	var resp minio.ErrorResponse
	if errors.As(err, &resp) {
		if resp.Code == "NoSuchVersion" || resp.StatusCode == http.StatusNotFound {
			return true
		}
		msg := strings.ToLower(resp.Message)
		if strings.Contains(msg, "no such version") || strings.Contains(msg, "version not found") {
			return true
		}
	}

	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "no such version") || strings.Contains(msg, "version not found")
}

// isS3AccessDenied checks whether an error represents an S3 access-denied response.
func isS3AccessDenied(err error) bool {
	if err == nil {
		return false
	}

	var resp minio.ErrorResponse
	if errors.As(err, &resp) {
		if resp.Code == "AccessDenied" || resp.StatusCode == http.StatusForbidden {
			return true
		}
		msg := strings.ToLower(resp.Message)
		if strings.Contains(msg, "access denied") || strings.Contains(msg, "forbidden") {
			return true
		}
	}

	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "access denied") || strings.Contains(msg, "forbidden")
}

// joinObjectKey joins an optional prefix with a key name.
func joinObjectKey(prefix string, name string) string {
	trimmedPrefix := strings.Trim(prefix, "/")
	trimmedName := strings.Trim(name, "/")
	if trimmedPrefix == "" {
		return trimmedName
	}
	return path.Join(trimmedPrefix, trimmedName)
}
