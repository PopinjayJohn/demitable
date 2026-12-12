package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/PopinjayJohn/demitable/internal/vault"
)

func copyDemoVault(t *testing.T, dst string) {
	t.Helper()
	src := filepath.Join("..", "..", "dev", "demo-campaign", "vault")
	err := filepath.Walk(src, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		if info.IsDir() {
			return os.MkdirAll(target, info.Mode())
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		return os.WriteFile(target, data, info.Mode())
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestHTTPNotesCountGMvsAnonymous(t *testing.T) {
	dir := t.TempDir()
	copyDemoVault(t, dir)

	v, err := vault.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	handler := muxWithVault(v)
	srv := httptest.NewServer(handler)
	defer srv.Close()

	tk := tokenKeyFor(v)
	gmTok, _ := issueToken(tk, tokenClaims{Kind: "gm"})

	// GM -> 1710 (all but the private journal)
	greq, _ := http.NewRequest("GET", srv.URL+"/api/v1/notes", nil)
	greq.Header.Set("Authorization", "Bearer "+gmTok)
	gresp, err := http.DefaultClient.Do(greq)
	if err != nil {
		t.Fatal(err)
	}
	var gout map[string]any
	json.NewDecoder(gresp.Body).Decode(&gout)
	io.Copy(io.Discard, gresp.Body)
	gresp.Body.Close()
	// anonymous -> the public corpus (plus the tide-wall notice)
	areq, _ := http.NewRequest("GET", srv.URL+"/api/v1/notes", nil)
	aresp, err := http.DefaultClient.Do(areq)
	if err != nil {
		t.Fatal(err)
	}
	var aout map[string]any
	json.NewDecoder(aresp.Body).Decode(&aout)
	io.Copy(io.Discard, aresp.Body)
	aresp.Body.Close()
	aitems, _ := aout["items"].([]any)
	// GM sees everything but the private journal; anonymous sees the
	// public corpus (plus the tide-wall notice). Absolute counts are
	// asserted nowhere: the DM's own prep (encounters, house rules)
	// legitimately adds vault files, and a hardcoded total would turn
	// every new note into a test failure. The invariants below are the
	// actual contract.
	gitems, _ := gout["items"].([]any)
	byUID := func(items []any) map[string]any {
		m := map[string]any{}
		for _, x := range items {
			if mm, ok := x.(map[string]any); ok {
				if u, ok := mm["uid"].(string); ok {
					m[u] = mm
				}
			}
		}
		return m
	}
	gmByUID := byUID(gitems)
	anonByUID := byUID(aitems)
	// Anonymous sees nothing the GM may not see.
	for u := range anonByUID {
		if _, ok := gmByUID[u]; !ok {
			t.Fatalf("anonymous sees %s, hidden from GM", u)
		}
	}
	// The private journal stays hidden from both.
	for _, u := range []string{"01KKPVGEW0992SF9SZ1BSKSEBT"} {
		if _, ok := gmByUID[u]; ok {
			t.Fatalf("private journal %s visible to GM", u)
		}
		if _, ok := anonByUID[u]; ok {
			t.Fatalf("private journal %s visible to anonymous", u)
		}
	}
	// A known GM-only note and (when the SRD mirror is present — it is a
	// transient local build input, absent on clean checkouts) a known
	// public note pin both ends.
	foundGM := false
	for _, x := range gitems {
		if mm, _ := x.(map[string]any); mm["uid"] == "01KKPVGEW0BGJQFM3R5HYXYX1Z" {
			foundGM = true // The Drowned Quarter (party): GM sees it
		}
	}
	if !foundGM {
		t.Fatal("GM lost a known party note")
	}
	if _, ok := gmByUID["62AA327DC02AEA445090D6D3A2"]; ok {
		foundPub := false
		for _, x := range aitems {
			if mm, _ := x.(map[string]any); mm["uid"] == "62AA327DC02AEA445090D6D3A2" {
				foundPub = true // Conditions (public SRD): anonymous sees it
			}
		}
		if !foundPub {
			t.Fatal("anonymous lost the public SRD note")
		}
	} else {
		t.Log("SRD mirror absent; skipping the public-corpus pin")
	}
	// The GM's view is strictly larger: hidden material exists.
	if len(gitems) <= len(aitems) {
		t.Fatalf("GM (%d) sees no more than anonymous (%d)", len(gitems), len(aitems))
	}
}
