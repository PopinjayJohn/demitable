package assets

import (
	"context"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestAsset404AndETag(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(dir+"/img.png", []byte("pngdata"), 0o644)

	allowAll := func(ctx context.Context, caller Caller, path string) bool { return true }
	h := Handler(dir, allowAll)

	req := httptest.NewRequest("GET", "/asset/img.png", nil)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != 200 {
		t.Fatalf("code=%d", w.Code)
	}
	if w.Header().Get("ETag") == "" {
		t.Fatal("no etag")
	}
	etag := w.Header().Get("ETag")

	req2 := httptest.NewRequest("GET", "/asset/img.png", nil)
	req2.Header.Set("If-None-Match", etag)
	w2 := httptest.NewRecorder()
	h.ServeHTTP(w2, req2)
	if w2.Code != 304 {
		t.Fatalf("code=%d", w2.Code)
	}

	denyAll := func(ctx context.Context, caller Caller, path string) bool { return false }
	h2 := Handler(dir, denyAll)
	req3 := httptest.NewRequest("GET", "/asset/img.png", nil)
	w3 := httptest.NewRecorder()
	h2.ServeHTTP(w3, req3)
	if w3.Code != 404 {
		t.Fatalf("code=%d", w3.Code)
	}
}

func TestAssetVideoContentTypes(t *testing.T) {
	dir := t.TempDir()
	allowAll := func(ctx context.Context, caller Caller, path string) bool { return true }
	h := Handler(dir, allowAll)
	for path, want := range map[string]string{
		"/asset/loop.mp4":  "video/mp4",
		"/asset/loop.webm": "video/webm",
		"/asset/loop.ogv":  "video/ogg",
	} {
		os.WriteFile(filepath.Join(dir, filepath.Base(path)), []byte("videodata"), 0o644)
		r := httptest.NewRequest("GET", path, nil)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 200 {
			t.Fatalf("%s: code=%d", path, w.Code)
		}
		if ct := w.Header().Get("Content-Type"); ct != want {
			t.Fatalf("%s: content-type = %q, want %q", path, ct, want)
		}
		// byte ranges still work for video (progressive load / seek).
		r2 := httptest.NewRequest("GET", path, nil)
		r2.Header.Set("Range", "bytes=0-3")
		w2 := httptest.NewRecorder()
		h.ServeHTTP(w2, r2)
		if w2.Code != 206 {
			t.Fatalf("%s: range code = %d, want 206", path, w2.Code)
		}
	}
}
