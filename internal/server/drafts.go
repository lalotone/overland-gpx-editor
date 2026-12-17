package server

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
)

// Planner drafts are unfinished plans: control points, places and a profile,
// never a routed line. They are kept apart from tracks so an unfinished plan
// cannot pass for a finished GPX. The server stores the JSON as it comes; the
// frontend owns its shape and validates what it reads back.
const (
	maxDraftBytes = 1 << 20
	maxDrafts     = 200
	// currentDraftID is the autosave slot, which does not count towards
	// maxDrafts: a full list must not stop the plan on screen being kept.
	currentDraftID = "current"
	draftFileExt   = ".json"
)

var (
	draftIDPattern   = regexp.MustCompile(`^(?:[a-f0-9]{32}|` + currentDraftID + `)$`)
	errTooManyDrafts = errors.New("too many drafts")
)

type storedDraft struct {
	ID        string          `json:"id"`
	UpdatedAt time.Time       `json:"updatedAt"`
	Plan      json.RawMessage `json:"plan"`
}

// draftStore keeps each owner's drafts under their own os.Root.
type draftStore struct {
	spaces *ownerSpaces
	mu     sync.RWMutex
}

func (d *draftStore) ids(root *os.Root) ([]string, error) {
	dir, err := root.Open(".")
	if err != nil {
		return nil, err
	}
	defer dir.Close()
	entries, err := dir.ReadDir(-1)
	if err != nil {
		return nil, err
	}
	var ids []string
	for _, entry := range entries {
		id, ok := strings.CutSuffix(entry.Name(), draftFileExt)
		if ok && entry.Type().IsRegular() && draftIDPattern.MatchString(id) {
			ids = append(ids, id)
		}
	}
	return ids, nil
}

// list returns the owner's drafts, most recently saved first.
func (d *draftStore) list(owner Owner) ([]storedDraft, error) {
	d.mu.RLock()
	defer d.mu.RUnlock()
	root, err := d.spaces.openSub(owner, ownerDraftsDir)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	ids, err := d.ids(root)
	if err != nil {
		return nil, err
	}
	drafts := make([]storedDraft, 0, len(ids))
	for _, id := range ids {
		info, err := root.Lstat(id + draftFileExt)
		if err != nil {
			return nil, err
		}
		plan, err := readFileLimitAt(root, id+draftFileExt, maxDraftBytes)
		// One damaged file must not hide the others.
		if err != nil || !json.Valid(plan) {
			continue
		}
		drafts = append(drafts, storedDraft{ID: id, UpdatedAt: info.ModTime().UTC(), Plan: plan})
	}
	sort.Slice(drafts, func(i, j int) bool { return drafts[i].UpdatedAt.After(drafts[j].UpdatedAt) })
	return drafts, nil
}

func (d *draftStore) save(owner Owner, id string, plan []byte) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	root, err := d.spaces.openSub(owner, ownerDraftsDir)
	if err != nil {
		return err
	}
	defer root.Close()
	if id != currentDraftID {
		ids, err := d.ids(root)
		if err != nil {
			return err
		}
		named := 0
		exists := false
		for _, other := range ids {
			if other != currentDraftID {
				named++
			}
			exists = exists || other == id
		}
		if !exists && named >= maxDrafts {
			return errTooManyDrafts
		}
	}
	return writeFileAtomic(root, id+draftFileExt, plan)
}

func (d *draftStore) remove(owner Owner, id string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	root, err := d.spaces.openSub(owner, ownerDraftsDir)
	if err != nil {
		return err
	}
	defer root.Close()
	return root.Remove(id + draftFileExt)
}

func resolveDraftID(w http.ResponseWriter, r *http.Request) (string, bool) {
	id := chi.URLParam(r, "id")
	if !draftIDPattern.MatchString(id) {
		writeError(w, http.StatusBadRequest, "Invalid draft ID")
		return "", false
	}
	return id, true
}

func (s *Server) handleListDrafts(w http.ResponseWriter, r *http.Request) {
	owner, _ := ownerOf(r)
	drafts, err := s.drafts.list(owner)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Could not read drafts")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string][]storedDraft{"drafts": drafts})
}

func (s *Server) handleSaveDraft(w http.ResponseWriter, r *http.Request) {
	id, ok := resolveDraftID(w, r)
	if !ok {
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxDraftBytes))
	if err != nil {
		writeError(w, http.StatusRequestEntityTooLarge, "Draft is too large")
		return
	}
	var plan map[string]json.RawMessage
	if json.Unmarshal(body, &plan) != nil || plan == nil {
		writeError(w, http.StatusBadRequest, "Draft must be a JSON object")
		return
	}
	owner, _ := ownerOf(r)
	switch err := s.drafts.save(owner, id, body); {
	case errors.Is(err, errTooManyDrafts):
		writeError(w, http.StatusConflict, "You have reached the limit of 200 drafts. Delete one first.")
	case err != nil:
		writeError(w, http.StatusInternalServerError, "Could not save the draft")
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (s *Server) handleDeleteDraft(w http.ResponseWriter, r *http.Request) {
	id, ok := resolveDraftID(w, r)
	if !ok {
		return
	}
	owner, _ := ownerOf(r)
	err := s.drafts.remove(owner, id)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		writeError(w, http.StatusInternalServerError, "Could not delete the draft")
		return
	}
	if err != nil {
		writeError(w, http.StatusNotFound, "Draft not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
