package host

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func rideHost(t *testing.T) (*Host, string) {
	t.Helper()
	dir := t.TempDir()
	root, err := os.OpenRoot(dir)
	require.NoError(t, err)
	t.Cleanup(func() { _ = root.Close() })
	require.NoError(t, os.Mkdir(filepath.Join(dir, "ride"), 0700))
	return &Host{root: root, token: "secret", URL: "http://127.0.0.1:1"}, filepath.Join(dir, "ride", "active.jsonl")
}

func rideRequest(h *Host, method, query string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, "/mobile/ride"+query, nil)
	request.AddCookie(&http.Cookie{Name: "overland", Value: h.token})
	response := httptest.NewRecorder()
	h.ServeHTTP(response, request)
	return response
}

func readRideChunk(t *testing.T, h *Host, from int64) rideChunk {
	t.Helper()
	response := rideRequest(h, "GET", fmt.Sprintf("?from=%d", from))
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	var chunk rideChunk
	require.NoError(t, json.Unmarshal(response.Body.Bytes(), &chunk))
	return chunk
}

func TestRideIsReadIncrementallyAtLineBoundaries(t *testing.T) {
	h, path := rideHost(t)
	assert.Empty(t, readRideChunk(t, h, 0).Records, "no ride yet")

	first := "{\"seg\":1}\n{\"t\":2,\"lat\":42,\"lon\":1,\"acc\":4}\n"
	require.NoError(t, os.WriteFile(path, []byte(first+`{"t":3,"la`), 0600))
	chunk := readRideChunk(t, h, 0)
	assert.Len(t, chunk.Records, 2)
	assert.EqualValues(t, len(first), chunk.Next, "a half-written line waits")

	// The process died there; the next segment starts on its own line.
	require.NoError(t, os.WriteFile(path, []byte(first+"{\"t\":3,\"la\n{\"seg\":9}\n"), 0600))
	chunk = readRideChunk(t, h, chunk.Next)
	require.Len(t, chunk.Records, 1, "the torn line is skipped, not fatal")
	assert.JSONEq(t, `{"seg":9}`, string(chunk.Records[0]))

	require.NoError(t, os.WriteFile(path, []byte("{\"seg\":20}\n"), 0600))
	assert.Equal(t, int64(0), readRideChunk(t, h, chunk.Next).Next, "a newer, shorter ride starts over")
}

func TestLongRideIsReadInBoundedChunksWithoutLosingPoints(t *testing.T) {
	h, path := rideHost(t)
	const points = 60_000
	var journal strings.Builder
	for i := range points {
		fmt.Fprintf(&journal, "{\"t\":%d,\"lat\":42.1234567,\"lon\":1.1234567,\"acc\":4.0}\n", i)
	}
	require.Greater(t, journal.Len(), maxRideChunk)
	require.NoError(t, os.WriteFile(path, []byte(journal.String()), 0600))
	read, from := 0, int64(0)
	for {
		chunk := readRideChunk(t, h, from)
		read, from = read+len(chunk.Records), chunk.Next
		if !chunk.More {
			break
		}
	}
	assert.Equal(t, points, read)
	assert.EqualValues(t, journal.Len(), from)
}

func TestRideIsOnlyClearedWhenEveryPointWasSeen(t *testing.T) {
	h, path := rideHost(t)
	require.NoError(t, os.WriteFile(path, []byte("{\"seg\":1}\n{\"seg\":2}\n"), 0600))
	assert.Equal(t, http.StatusBadRequest, rideRequest(h, "DELETE", "").Code)
	assert.Equal(t, http.StatusBadRequest, rideRequest(h, "DELETE", "?size=-1").Code)
	assert.Equal(t, http.StatusConflict, rideRequest(h, "DELETE", "?size=10").Code)
	assert.FileExists(t, path)
	assert.Equal(t, http.StatusNoContent, rideRequest(h, "DELETE", "?size=20").Code)
	assert.NoFileExists(t, path)
	assert.Equal(t, http.StatusNoContent, rideRequest(h, "DELETE", "?size=20").Code, "a retry is harmless")
	assert.Equal(t, http.StatusMethodNotAllowed, rideRequest(h, "POST", "").Code)

	unauthorized := httptest.NewRecorder()
	h.ServeHTTP(unauthorized, httptest.NewRequest("GET", "/mobile/ride", nil))
	assert.Equal(t, http.StatusUnauthorized, unauthorized.Code)
}
