package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func listDrafts(t *testing.T, s *Server, owner Owner) []storedDraft {
	t.Helper()
	rec := doAs(t, s, owner, http.MethodGet, "/drafts", nil, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("list = %d %s", rec.Code, rec.Body)
	}
	var body struct{ Drafts []storedDraft }
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	return body.Drafts
}

func TestDraftsBelongToTheirOwnerAndStayOutOfTheLibrary(t *testing.T) {
	s, err := New(Config{DataDir: t.TempDir(), RequireOwner: true})
	if err != nil {
		t.Fatal(err)
	}
	cleanupTestServer(t, s)
	id := strings.Repeat("a", 32)
	put := func(owner Owner, id, body string) int {
		return doAs(t, s, owner, http.MethodPut, "/drafts/"+id, strings.NewReader(body), nil).Code
	}
	if code := put(ownerA, id, `{"name":"Teruel"}`); code != http.StatusNoContent {
		t.Fatalf("save = %d", code)
	}
	// The same ID in another account is a different draft.
	if got := listDrafts(t, s, ownerB); len(got) != 0 {
		t.Fatalf("B sees %v", got)
	}
	if rec := doAs(t, s, ownerB, http.MethodDelete, "/drafts/"+id, nil, nil); rec.Code != http.StatusNotFound {
		t.Fatalf("B deletes A's draft = %d", rec.Code)
	}
	put(ownerB, id, `{"name":"Other"}`)
	if code := put(ownerA, id, `{"name":"Teruel 2"}`); code != http.StatusNoContent {
		t.Fatalf("replace = %d", code)
	}
	got := listDrafts(t, s, ownerA)
	if len(got) != 1 || got[0].ID != id || string(got[0].Plan) != `{"name":"Teruel 2"}` || time.Since(got[0].UpdatedAt) > time.Minute {
		t.Fatalf("A's drafts = %+v", got)
	}
	if rec := doAs(t, s, ownerA, http.MethodGet, "/files", nil, nil); strings.Contains(rec.Body.String(), id) {
		t.Fatalf("draft in the library: %s", rec.Body)
	}
	if rec := doAs(t, s, ownerA, http.MethodDelete, "/drafts/"+id, nil, nil); rec.Code != http.StatusNoContent {
		t.Fatalf("delete = %d", rec.Code)
	}
	if len(listDrafts(t, s, ownerA)) != 0 || len(listDrafts(t, s, ownerB)) != 1 {
		t.Fatal("delete crossed accounts or did nothing")
	}
}

func TestDraftsRefuseBadInputAndKeepTheAutosaveSlot(t *testing.T) {
	dir := t.TempDir()
	s, err := New(Config{DataDir: dir})
	if err != nil {
		t.Fatal(err)
	}
	cleanupTestServer(t, s)
	for _, id := range []string{"short", strings.Repeat("A", 32), "..%2Fowner.key", strings.Repeat("a", 32) + ".json"} {
		if rec := do(t, s, http.MethodPut, "/drafts/"+id, strings.NewReader(`{}`)); rec.Code != http.StatusBadRequest && rec.Code != http.StatusNotFound {
			t.Errorf("id %q = %d", id, rec.Code)
		}
	}
	for body, want := range map[string]int{
		`not json`: 400, `[]`: 400, `null`: 400, ``: 400,
		`{"a":"` + strings.Repeat("x", maxDraftBytes) + `"}`: 413,
	} {
		if rec := do(t, s, http.MethodPut, "/drafts/current", strings.NewReader(body)); rec.Code != want {
			t.Errorf("body of %d bytes = %d, want %d", len(body), rec.Code, want)
		}
	}
	for i := range maxDrafts {
		if rec := do(t, s, http.MethodPut, fmt.Sprintf("/drafts/%032x", i), strings.NewReader(`{}`)); rec.Code != http.StatusNoContent {
			t.Fatalf("draft %d = %d", i, rec.Code)
		}
	}
	if rec := do(t, s, http.MethodPut, fmt.Sprintf("/drafts/%032x", maxDrafts), strings.NewReader(`{}`)); rec.Code != http.StatusConflict {
		t.Errorf("over the limit = %d", rec.Code)
	}
	// A full list still lets an existing draft change and the plan on screen be kept.
	for _, id := range []string{fmt.Sprintf("%032x", 0), "current"} {
		if rec := do(t, s, http.MethodPut, "/drafts/"+id, strings.NewReader(`{"b":1}`)); rec.Code != http.StatusNoContent {
			t.Errorf("%s when full = %d", id, rec.Code)
		}
	}
	damaged := filepath.Join(dir, ownersDir, string(LocalOwner), ownerDraftsDir, fmt.Sprintf("%032x.json", 1))
	if err := os.WriteFile(damaged, []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := listDrafts(t, s, LocalOwner); len(got) != maxDrafts {
		t.Errorf("listed %d drafts with one damaged, want %d", len(got), maxDrafts)
	}
}
