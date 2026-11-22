package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func testFS() fstest.MapFS {
	return fstest.MapFS{
		"index.html":    {Data: []byte("<html>shell</html>")},
		"assets/app.js": {Data: []byte("console.log(1)")},
	}
}

func TestSPAIndexServesShell(t *testing.T) {
	m := http.NewServeMux()
	m.Handle("/", http.FileServer(http.FS(testFS())))
	RegisterSPA(m, testFS())

	for _, path := range []string{
		"/wiki", "/wiki/", "/wiki/viewer?note=u1", "/wiki/editor",
		"/wiki/explorer", "/wiki/player", "/wiki/chat", "/vtt", "/vtt/", "/creator", "/creator/",
	} {
		req := httptest.NewRequest("GET", path, nil)
		rec := httptest.NewRecorder()
		m.ServeHTTP(rec, req)
		res := rec.Result()
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode != 200 {
			t.Errorf("%s: status = %d, want 200", path, res.StatusCode)
			continue
		}
		if string(body) != "<html>shell</html>" {
			t.Errorf("%s: body = %q, want the shell", path, body)
		}
		if ct := res.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
			t.Errorf("%s: content-type = %q, want text/html", path, ct)
		}
	}
}

func TestSPAUnknownPathsStill404(t *testing.T) {
	m := http.NewServeMux()
	m.Handle("/", http.FileServer(http.FS(testFS())))
	RegisterSPA(m, testFS())

	for _, path := range []string{
		"/nope", "/api/v1/nope", "/assets/missing.js",
	} {
		req := httptest.NewRequest("GET", path, nil)
		rec := httptest.NewRecorder()
		m.ServeHTTP(rec, req)
		if rec.Code != 404 {
			t.Errorf("%s: status = %d, want 404", path, rec.Code)
		}
	}

	// Unknown sub-paths of app routes still get the shell; the client
	// router normalises them home.
	req := httptest.NewRequest("GET", "/wiki/nope/deep", nil)
	rec := httptest.NewRecorder()
	m.ServeHTTP(rec, req)
	if rec.Code != 200 || rec.Body.String() != "<html>shell</html>" {
		t.Errorf("deep app path: status = %d, body = %q", rec.Code, rec.Body.String())
	}
}

func TestSPAAssetsStillServe(t *testing.T) {
	m := http.NewServeMux()
	m.Handle("/", http.FileServer(http.FS(testFS())))
	RegisterSPA(m, testFS())

	req := httptest.NewRequest("GET", "/assets/app.js", nil)
	rec := httptest.NewRecorder()
	m.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("asset status = %d, want 200", rec.Code)
	}
	if rec.Body.String() != "console.log(1)" {
		t.Errorf("asset body = %q", rec.Body.String())
	}
}
