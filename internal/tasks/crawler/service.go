package crawler

import (
	"context"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/Laisky/errors/v2"
	gutils "github.com/Laisky/go-utils/v6"
	"github.com/Laisky/zap"
	mapset "github.com/deckarep/golang-set/v3"

	"github.com/Laisky/go-ramjet/library/log"
	"github.com/Laisky/go-ramjet/library/searchbudget"
)

var httpCli *http.Client

func init() {
	var err error
	httpCli, err = gutils.NewHTTPClient()
	if err != nil {
		log.Logger.Panic("new http client", zap.Error(err))
	}
}

type Service struct {
	dao         *Dao
	searchCache *searchbudget.Cache[[]SearchResult]
}

func NewService(ctx context.Context, addr, dbName, user, pwd, docusColName string) (*Service, error) {
	dao, err := NewDao(ctx, addr, dbName, user, pwd, docusColName)
	if err != nil {
		return nil, err
	}

	return &Service{
		dao:         dao,
		searchCache: newSearchCache(),
	}, nil
}

// func (s *Service) RemoveOldPages() error {
// 	return s.dao.RemoveLegacy(time.Now().Add(10 * time.Minute))
// }

var searchGate = searchbudget.NewGate("crawler", 8)

func newSearchCache() *searchbudget.Cache[[]SearchResult] {
	return searchbudget.NewCache[[]SearchResult]("crawler", 256, 8<<20, time.Minute)
}

func cacheSearchResults(cache *searchbudget.Cache[[]SearchResult], key string, results []SearchResult) {
	weight := len(results) * 80 // four string headers and ObjectID on a 64-bit build
	for _, result := range results {
		weight += len(result.Context) + len(result.Title) + len(result.URL) + len(result.Text)
	}
	cache.StoreCopy(key, results, weight, func(results []SearchResult) []SearchResult {
		if results == nil {
			return nil
		}
		copied := make([]SearchResult, len(results))
		for i, result := range results {
			result.Context = strings.Clone(result.Context)
			result.Title = strings.Clone(result.Title)
			result.URL = strings.Clone(result.URL)
			result.Text = strings.Clone(result.Text)
			copied[i] = result
		}
		return copied
	})
}

func (s *Service) Search(ctx context.Context, text string) (rets []SearchResult, err error) {
	if data, ok := s.searchCache.Load(text); ok {
		return data, nil
	}

	if !searchGate.Try() {
		return nil, searchbudget.ErrBusy
	}
	defer searchGate.Release()
	if data, ok := s.searchCache.Load(text); ok {
		return data, nil
	}

	rets, err = s.dao.Search(ctx, text)
	if err != nil {
		return nil, errors.Wrapf(err, "search %s", text)
	}

	cacheSearchResults(s.searchCache, text, rets)
	return rets, nil
}

func (s *Service) CrawlAllPages(ctx context.Context, sitemaps []string) error {
	startAt := gutils.Clock.GetUTCNow()
	for _, u := range loadAllURLs(ctx, sitemaps) {
		log.Logger.Debug("crawl", zap.String("url", u))
		raw, err := httpGet(ctx, u)
		if err != nil {
			log.Logger.Error("crawl page", zap.String("url", u), zap.Error(err))
			continue
		}

		text := extractAllText(raw)
		title := extractTitle(raw)
		if err := s.dao.Save(ctx, title, text, u); err != nil {
			return errors.Wrapf(err, "save text `%s`", u)
		}
	}

	if err := s.dao.RemoveLegacy(ctx, startAt); err != nil {
		return errors.Wrapf(err, "remove legacy before %s", startAt.Format(time.RFC3339))
	}

	return nil
}

var regexpLoadURLFromSitemap = regexp.MustCompile(`<loc>(.*?)</loc>`)

func loadAllURLs(ctx context.Context, sitemaps []string) []string {
	urls := mapset.NewSet[string]()
	for _, s := range sitemaps {
		cnt, err := httpGet(ctx, s)
		if err != nil {
			log.Logger.Error("get sitemap", zap.String("url", s), zap.Error(err))
			continue
		}

		for _, matched := range regexpLoadURLFromSitemap.FindAllStringSubmatch(cnt, -1) {
			urls.Add(matched[1])
		}
	}

	return urls.ToSlice()
}

var (
	regexpExtractText  = regexp.MustCompile(`<[\w\d =]+>(.*?)</\w+>`)
	regexpExtractTitle = regexp.MustCompile(`<title>(.*?)</title>`)
)

func extractTitle(raw string) string {
	for _, matched := range regexpExtractTitle.FindAllStringSubmatch(raw, -1) {
		return matched[1]
	}

	return ""
}

func extractAllText(raw string) string {
	var result string
	for _, matched := range regexpExtractText.FindAllStringSubmatch(raw, -1) {
		result += matched[1]
	}

	return result
}

func httpGet(ctx context.Context, url string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", errors.Wrapf(err, "new request")
	}

	resp, err := httpCli.Do(req) //nolint: bodyclose
	if err != nil {
		return "", errors.Wrapf(err, "get url %s", url)
	}
	defer gutils.LogErr(resp.Body.Close, log.Logger) // nolint: errcheck,gosec

	if resp.StatusCode != http.StatusOK {
		return "", errors.Errorf("status code %d", resp.StatusCode)
	}

	// Limit response body to 10MB to prevent memory exhaustion from malicious sites
	cnt, err := io.ReadAll(io.LimitReader(resp.Body, 10*1024*1024))
	if err != nil {
		return "", errors.Wrapf(err, "read body")
	}

	return string(cnt), nil
}
