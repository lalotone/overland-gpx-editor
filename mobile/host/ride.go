package host

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strconv"
)

// rideJournal is appended by the native recorder (mobile/android/RideJournal.java),
// which keeps running when the WebView or this server does not.
const rideJournal = "ride/active.jsonl"

// maxRideChunk bounds one reply; a longer ride is read in several.
const maxRideChunk = 2 << 20

type rideChunk struct {
	// Next is the offset to ask for next, always at a line boundary.
	Next int64 `json:"next"`
	// More is set when complete lines remain beyond this reply.
	More    bool              `json:"more"`
	Records []json.RawMessage `json:"records"`
}

// ride serves the recording in progress, or one that was interrupted. It only
// ever reads and, once the page has saved the ride, deletes: starting and
// stopping belong to Android.
func (h *Host) ride(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		from, err := offset(r, "from")
		if err != nil {
			http.Error(w, "Invalid ride offset", http.StatusBadRequest)
			return
		}
		chunk, err := h.readRide(from)
		if err != nil {
			http.Error(w, "Cannot read the recorded ride", http.StatusInternalServerError)
			return
		}
		reply(w, chunk)
	case http.MethodDelete:
		size, err := offset(r, "size")
		if err != nil || !r.URL.Query().Has("size") {
			http.Error(w, "Invalid ride size", http.StatusBadRequest)
			return
		}
		info, err := h.root.Stat(rideJournal)
		if errors.Is(err, os.ErrNotExist) {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if err != nil {
			http.Error(w, "Cannot read the recorded ride", http.StatusInternalServerError)
			return
		}
		// Points the page has not seen would be lost with the file.
		if info.Size() > size {
			http.Error(w, "The ride has newer points than the ones saved", http.StatusConflict)
			return
		}
		if err := h.root.Remove(rideJournal); err != nil {
			http.Error(w, "Cannot clear the recorded ride", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	default:
		w.Header().Set("Allow", "GET, DELETE")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
	}
}

func offset(r *http.Request, name string) (int64, error) {
	raw := r.URL.Query().Get(name)
	if raw == "" {
		return 0, nil
	}
	value, err := strconv.ParseInt(raw, 10, 64)
	if err == nil && value < 0 {
		err = strconv.ErrRange
	}
	return value, err
}

func (h *Host) readRide(from int64) (rideChunk, error) {
	chunk := rideChunk{Records: []json.RawMessage{}}
	file, err := h.root.Open(rideJournal)
	if errors.Is(err, os.ErrNotExist) {
		return chunk, nil
	}
	if err != nil {
		return chunk, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return chunk, err
	}
	// Shorter than what the page already read: a different, newer ride. An
	// offset of zero tells it to start over.
	if from > info.Size() {
		return chunk, nil
	}
	data, err := io.ReadAll(io.NewSectionReader(file, from, maxRideChunk))
	if err != nil {
		return chunk, err
	}
	// A line still being written, or cut by the bound, waits for the next read.
	data = data[:bytes.LastIndexByte(data, '\n')+1]
	chunk.Next = from + int64(len(data))
	chunk.More = len(data) > 0 && chunk.Next < info.Size()
	for line := range bytes.Lines(data) {
		// Power loss can leave one torn line; the points around it are good.
		if line = bytes.TrimSpace(line); json.Valid(line) {
			chunk.Records = append(chunk.Records, json.RawMessage(line))
		}
	}
	return chunk, nil
}
