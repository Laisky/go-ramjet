// Package http is a http handler package for jav tasks
package http

import (
	"net/http"
	"sync"
	"time"

	"github.com/Laisky/errors/v2"
	gmw "github.com/Laisky/gin-middlewares/v7"
	gset "github.com/deckarep/golang-set/v3"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo/options"
	"golang.org/x/sync/errgroup"

	"github.com/Laisky/go-ramjet/internal/tasks/jav/dto"
	"github.com/Laisky/go-ramjet/internal/tasks/jav/model"
	"github.com/Laisky/go-ramjet/internal/tasks/jav/service"
	"github.com/Laisky/go-ramjet/library/db/mongosearch"
	"github.com/Laisky/go-ramjet/library/searchbudget"
	"github.com/Laisky/go-ramjet/library/web"
)

var searchCache = newSearchCache()
var searchGate = searchbudget.NewGate("jav_search", 4)

func newSearchCache() *searchbudget.Cache[[]*dto.MovieResponse] {
	return searchbudget.NewCache[[]*dto.MovieResponse]("jav_search", 256, 16<<20, time.Hour)
}

func movieResultsWeight(movies []*dto.MovieResponse) int {
	weight := len(movies) * 8 // one pointer per item on a 64-bit build
	for _, movie := range movies {
		weight += movie.CacheWeight()
	}
	return weight
}

func cloneMovieResults(movies []*dto.MovieResponse) []*dto.MovieResponse {
	if movies == nil {
		return nil
	}
	result := make([]*dto.MovieResponse, len(movies))
	for i, movie := range movies {
		result[i] = movie.Clone()
	}
	return result
}

// maxSearchQueryBytes bounds the `q` parameter. Search is a substring match,
// so a query longer than every stored word can never match anything; the bound
// sits far above any plausible word yet far below MongoDB's ~32 KiB regex
// limit, and it also caps the size of each searchCache key.
const maxSearchQueryBytes = 512

// wordFilter builds the fulltext filter for the user-supplied search query.
//
// The query is a literal, case-insensitive substring (see
// mongosearch.LiteralSubstring): pattern syntax such as a catastrophic-
// backtracking pattern, anchors, classes or alternation only matches itself,
// and the typed BSON regular expression can never become an operator. (An
// empty query still matches every word, limited to 30 results, as before.)
//
// Parameters:
//   - query: raw `q` parameter from the request.
//
// Returns:
//   - bson.D: filter matching fulltext documents whose word contains query.
func wordFilter(query string) bson.D {
	return bson.D{{Key: "word", Value: mongosearch.LiteralSubstring(query)}}
}

// Search is a http handler to search movies
func Search(ctx *gin.Context) {
	query := ctx.Query("q")
	// Queries MongoDB refuses as a pattern are a client error here; reaching
	// the database they would fail in web.AbortErr, which logs at the alerting
	// ERROR level.
	if err := mongosearch.ValidateQuery(query, maxSearchQueryBytes); err != nil {
		ctx.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"err": err.Error()})
		return
	}

	// search cache
	if res, ok := searchCache.Load(query); ok {
		ctx.JSON(200, res)
		return
	}

	if !searchGate.Try() {
		searchbudget.RejectHTTP(ctx, "err")
		return
	}
	defer searchGate.Release()
	if res, ok := searchCache.Load(query); ok {
		ctx.JSON(http.StatusOK, res)
		return
	}

	var docus []model.Fulltext
	cur, err := model.GetColFulltext().
		Find(gmw.Ctx(ctx),
			wordFilter(query),
			options.Find().SetLimit(30),
		)
	if web.AbortErr(ctx, errors.Wrap(err, "search fulltext")) {
		return
	}
	err = cur.All(gmw.Ctx(ctx), &docus)
	if web.AbortErr(ctx, errors.Wrap(err, "search fulltext")) {
		return
	}

	moviesSet := gset.NewSet[string]()
	var movies []*dto.MovieResponse
	var mutex sync.Mutex
	var pool errgroup.Group
	pool.SetLimit(10)
	for _, docu := range docus {
		pool.Go(func() (err error) {
			for i := range docu.Movies {
				if moviesSet.Contains(docu.Movies[i].Hex()) {
					continue
				}

				movie, err := service.GetMovieInfo(gmw.Ctx(ctx), docu.Movies[i])
				if err != nil {
					return errors.Wrap(err, "get movie info")
				}

				mutex.Lock()
				moviesSet.Add(docu.Movies[i].Hex())
				movies = append(movies, movie)
				if len(movies) > 100 {
					mutex.Unlock()
					return nil
				}
				mutex.Unlock()
			}

			return nil
		})
	}

	err = pool.Wait()
	if web.AbortErr(ctx, errors.Wrap(err, "get movie info")) {
		return
	}

	// update cache
	searchCache.StoreCopy(query, movies, movieResultsWeight(movies), cloneMovieResults)

	ctx.JSON(http.StatusOK, movies)
}
