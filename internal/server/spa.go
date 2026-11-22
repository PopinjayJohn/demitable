package server

import (
	"bytes"
	"io/fs"
	"net/http"
	"time"
)

// appRoutes are the client-side routes (history API). The shell owns
// them; the server answers each with index.html so a reload or a deep
// link lands on the app instead of a 404. Everything else keeps the
// FileServer behaviour (assets serve, unknown files 404).
var appRoutes = []string{
	"/wiki", "/wiki/",
	"/vtt", "/vtt/",
	"/creator", "/creator/",
}

// RegisterSPA rewrites the client-side routes to the embedded shell.
// Unknown paths — including unknown /api/* paths — keep their 404.
func RegisterSPA(m *http.ServeMux, fsys fs.FS) {
	data, err := fs.ReadFile(fsys, "index.html")
	if err != nil {
		return
	}
	modtime := time.Now().UTC()
	for _, p := range appRoutes {
		p := p
		m.HandleFunc("GET "+p, func(w http.ResponseWriter, r *http.Request) {
			http.ServeContent(w, r, "index.html", modtime, bytes.NewReader(data))
		})
	}
}
