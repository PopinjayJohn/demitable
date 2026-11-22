package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/PopinjayJohn/demitable/internal/vault"
)

// A campaign the party can see, a location in it with a frontmatter map,
// and a GM-only note with its own map. The maps live under Assets/.
func f0bVaultWithMap(t *testing.T) (string, *vault.Vault) {
	t.Helper()
	dir := t.TempDir()
	write := func(rel, content string) {
		t.Helper()
		full := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("Campaigns/C.md", "---\ntype: campaign\nuid: c1\nname: C\ncampaign: \"[[C]]\"\nvisibility: party\nworkflow: active\nmembers: [p1]\n---\n\n# C\n")
	write("Notes/Loc.md", "---\ntype: location\nuid: loc1\nname: Loc\ncampaign: \"[[C]]\"\nvisibility: party\nworkflow: active\nmap: \"Assets/m.png\"\n---\n\n# Loc\n")
	write("Notes/Secret.md", "---\ntype: location\nuid: sec1\nname: Secret\nvisibility: gm\nworkflow: active\nmap: \"Assets/secret.png\"\n---\n\n# Secret\n")
	write("Assets/m.png", "pngdata")
	write("Assets/secret.png", "pngdata")
	v, err := vault.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	return dir, v
}

func TestAssetFrontmatterMapVisible(t *testing.T) {
	_, v := f0bVaultWithMap(t)
	member := vault.Account("p1", "[[C]]")
	anon := vault.Anonymous()

	if !assetVisible(v, member, "Assets/m.png") {
		t.Error("party-visible note's frontmatter map is not visible to a member")
	}
	if assetVisible(v, anon, "Assets/m.png") {
		t.Error("public map reachable by anonymous without a visible note")
	}
	if assetVisible(v, member, "Assets/secret.png") {
		t.Error("GM-only note's frontmatter map leaked to a member")
	}
	if !assetVisible(v, vault.GM(), "Assets/secret.png") {
		t.Error("GM cannot see GM-only map")
	}
}

func TestAssetFrontmatterMapHTTP(t *testing.T) {
	_, v := f0bVaultWithMap(t)
	srv := httptest.NewServer(muxWithVault(v))
	defer srv.Close()
	memberTok, _ := issueToken(tokenKeyFor(v), tokenClaims{Kind: "account", ID: "p1", Campaigns: []string{"[[C]]"}})

	get := func(token, path string) int {
		req, _ := http.NewRequest("GET", srv.URL+path, nil)
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		r, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer r.Body.Close()
		return r.StatusCode
	}

	if code := get(memberTok, "/asset/Assets/m.png"); code != 200 {
		t.Fatalf("member map: got %d, want 200", code)
	}
	if code := get("", "/asset/Assets/m.png"); code != 404 {
		t.Fatalf("anonymous map: got %d, want 404", code)
	}
	if code := get(memberTok, "/asset/Assets/secret.png"); code != 404 {
		t.Fatalf("member GM-only map: got %d, want 404", code)
	}
	if code := get(memberTok, "/asset/Assets/nope.png"); code != 404 {
		t.Fatalf("missing asset: got %d, want 404", code)
	}
}
