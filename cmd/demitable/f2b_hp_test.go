package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/PopinjayJohn/demitable/internal/vault"
)

func f2bPost(t *testing.T, srv, token, path string, body any) (int, map[string]any) {
	t.Helper()
	var r io.Reader
	if body != nil {
		bb, _ := json.Marshal(body)
		r = bytes.NewReader(bb)
	}
	req, err := http.NewRequest("POST", srv+path, r)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out map[string]any
	json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func f2bGet(t *testing.T, srv, token, path string) (int, map[string]any) {
	t.Helper()
	req, err := http.NewRequest("GET", srv+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out map[string]any
	json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func f2bPut(t *testing.T, srv, token, path string, body any) (int, map[string]any) {
	t.Helper()
	bb, _ := json.Marshal(body)
	req, err := http.NewRequest("PUT", srv+path, bytes.NewReader(bb))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out map[string]any
	json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func f2bTokenHP(t *testing.T, srv, gmToken, sid, eid, tid string) any {
	t.Helper()
	code, body := f2bGet(t, srv, gmToken, "/api/v1/sessions/"+sid+"/encounters/"+eid)
	if code != 200 {
		t.Fatalf("get encounter: %d", code)
	}
	enc, _ := body["encounter"].(map[string]any)
	var toks []any
	if enc != nil {
		toks, _ = enc["tokens"].([]any)
	}
	if toks == nil {
		toks, _ = body["tokens"].([]any)
	}
	for _, x := range toks {
		if m, ok := x.(map[string]any); ok && fmt.Sprint(m["id"]) == tid {
			return m["hp"]
		}
	}
	t.Fatalf("token %s not found", tid)
	return nil
}

func TestF2BHP_MoveRoundTripAndValidation(t *testing.T) {
	_, _, srv, gmToken := f2bEnv(t)
	sid, _ := f2bCreateSession(t, srv, gmToken)

	code, c := f2bPost(t, srv.URL, gmToken, "/api/v1/encounters", map[string]any{
		"session_id": sid, "name": "hp", "tokens": []any{map[string]any{"id": "t1", "x": 0, "y": 0}},
	})
	if code != 200 {
		t.Fatalf("create: %d %+v", code, c)
	}
	eid, _ := c["uid"].(string)

	move := "/api/v1/sessions/" + sid + "/encounters/" + eid + "/tokens/t1/move"

	// GM sets HP: persists and reads back exactly.
	if code, _ := f2bPost(t, srv.URL, gmToken, move, map[string]any{"hp": 25}); code != 200 {
		t.Fatalf("gm move hp: %d", code)
	}
	if got := f2bTokenHP(t, srv.URL, gmToken, sid, eid, "t1"); got != float64(25) {
		t.Fatalf("hp = %v, want 25", got)
	}
	// Non-numeric HP is rejected, not stored.
	if code, _ := f2bPost(t, srv.URL, gmToken, move, map[string]any{"hp": "high"}); code != 400 {
		t.Fatalf("string hp: got %d, want 400", code)
	}
	if got := f2bTokenHP(t, srv.URL, gmToken, sid, eid, "t1"); got != float64(25) {
		t.Fatalf("hp after rejected write = %v, want 25", got)
	}
	// Full-state PUT carries HP too.
	if code, _ := f2bPut(t, srv.URL, gmToken, "/api/v1/sessions/"+sid+"/encounters/"+eid, map[string]any{
		"tokens": []any{map[string]any{"id": "t1", "x": 1, "y": 2, "hp": 7}},
	}); code != 200 {
		t.Fatalf("put hp: %d", code)
	}
	if got := f2bTokenHP(t, srv.URL, gmToken, sid, eid, "t1"); got != float64(7) {
		t.Fatalf("hp after put = %v, want 7", got)
	}
}

func TestF2BHP_TurnGateParityWithMove(t *testing.T) {
	_, _, srv, gmToken := f2bEnv(t)
	sid, joinCode := f2bCreateSession(t, srv, gmToken)
	f2bAddSeat(t, srv, gmToken, sid, "guest", "", "")
	tok := mustSeatToken(t, srv, sid, joinCode)

	mkEncounter := func(name string, body map[string]any) string {
		t.Helper()
		body["session_id"] = sid
		body["name"] = name
		code, c := f2bPost(t, srv.URL, gmToken, "/api/v1/encounters", body)
		if code != 200 {
			t.Fatalf("create %s: %d %+v", name, code, c)
		}
		eid, _ := c["uid"].(string)
		if eid == "" {
			t.Fatalf("no eid: %+v", c)
		}
		return eid
	}
	move := func(eid string) string {
		return "/api/v1/sessions/" + sid + "/encounters/" + eid + "/tokens/t1/move"
	}
	eidFree := mkEncounter("free", map[string]any{"tokens": []any{map[string]any{"id": "t1", "x": 0, "y": 0}}})
	eidGated := mkEncounter("gated", map[string]any{
		"tokens":     []any{map[string]any{"id": "t1", "x": 0, "y": 0}},
		"initiative": []any{"someone-else"},
	})

	// Control, no initiative: the seat moves and heals freely.
	if code, _ := f2bPost(t, srv.URL, tok, move(eidFree), map[string]any{"x": 10}); code != 200 {
		t.Fatalf("control move x: %d", code)
	}
	if code, _ := f2bPost(t, srv.URL, tok, move(eidFree), map[string]any{"hp": 10}); code != 200 {
		t.Fatalf("control move hp: %d", code)
	}

	// Gated: someone else holds the turn — hp is denied exactly like a move.
	codeX, _ := f2bPost(t, srv.URL, tok, move(eidGated), map[string]any{"x": 20})
	codeH, _ := f2bPost(t, srv.URL, tok, move(eidGated), map[string]any{"hp": 5})
	if codeX == 200 || codeH == 200 {
		t.Fatalf("gated move allowed: x=%d hp=%d", codeX, codeH)
	}
	if codeX != codeH {
		t.Fatalf("hp gate differs from move gate: x=%d hp=%d", codeX, codeH)
	}

	// Anonymous: likewise identical denial on both.
	codeX, _ = f2bPost(t, srv.URL, "", move(eidGated), map[string]any{"x": 30})
	codeH, _ = f2bPost(t, srv.URL, "", move(eidGated), map[string]any{"hp": 6})
	if codeX != codeH {
		t.Fatalf("anonymous gate differs: x=%d hp=%d", codeX, codeH)
	}

	// GM bypasses the turn gate for both alike.
	if code, _ := f2bPost(t, srv.URL, gmToken, move(eidGated), map[string]any{"x": 40}); code != 200 {
		t.Fatalf("gm move x: %d", code)
	}
	if code, _ := f2bPost(t, srv.URL, gmToken, move(eidGated), map[string]any{"hp": 41}); code != 200 {
		t.Fatalf("gm move hp: %d", code)
	}
	if got := f2bTokenHP(t, srv.URL, gmToken, sid, eidGated, "t1"); got != float64(41) {
		t.Fatalf("hp after gm write = %v, want 41", got)
	}
}

func TestF2BHP_InitFromVisibleNote(t *testing.T) {
	dir, v, srv, gmToken := f2bEnv(t)
	char := "---\ntype: character\nuid: pc1\nname: PC\nvisibility: party\nworkflow: active\ndata:\n  hit_points: 24\n---\n\n# PC\n"
	if err := os.WriteFile(filepath.Join(dir, "pc.md"), []byte(char), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := v.Load(); err != nil {
		t.Fatal(err)
	}
	sid, _ := f2bCreateSession(t, srv, gmToken)
	code, c := f2bPost(t, srv.URL, gmToken, "/api/v1/encounters", map[string]any{
		"session_id": sid, "name": "init", "tokens": []any{map[string]any{"id": "t1", "note_uid": "pc1"}},
	})
	if code != 200 {
		t.Fatalf("create: %d", code)
	}
	eid, _ := c["uid"].(string)
	if got := f2bTokenHP(t, srv.URL, gmToken, sid, eid, "t1"); got != float64(24) {
		t.Fatalf("init hp = %v, want 24", got)
	}

	// Explicit HP on create wins over the note.
	code, c = f2bPost(t, srv.URL, gmToken, "/api/v1/encounters", map[string]any{
		"session_id": sid, "name": "init2", "tokens": []any{map[string]any{"id": "t2", "note_uid": "pc1", "hp": 9}},
	})
	if code != 200 {
		t.Fatalf("create: %d", code)
	}
	eid2, _ := c["uid"].(string)
	if got := f2bTokenHP(t, srv.URL, gmToken, sid, eid2, "t2"); got != float64(9) {
		t.Fatalf("explicit hp = %v, want 9", got)
	}
}

func TestF2BHP_InitRespectsVisibility(t *testing.T) {
	dir, v := f0bVaultWithNote(t, "---\ntype: character\nuid: hidden1\nname: Hidden\nvisibility: gm\nworkflow: active\ndata:\n  hit_points: 99\n---\n\n# Hidden\n")
	_ = dir
	anon := vault.Anonymous()
	tok := &encounterToken{ID: "t", NoteUID: "hidden1"}
	initTokenHP(v, anon, tok)
	if tok.HP != nil {
		t.Fatalf("hidden note initialised HP for a caller who may not see it: %v", tok.HP)
	}
	initTokenHP(v, vault.GM(), tok)
	if tok.HP != float64(99) {
		t.Fatalf("gm init hp = %v, want 99", tok.HP)
	}

	// An explicit value is never overwritten.
	tok2 := &encounterToken{ID: "t2", NoteUID: "hidden1", HP: float64(3)}
	initTokenHP(v, vault.GM(), tok2)
	if tok2.HP != float64(3) {
		t.Fatalf("preset hp overwritten: %v", tok2.HP)
	}

	// A note without hit_points leaves HP absent.
	plain := &encounterToken{ID: "t3", NoteUID: "hidden1"}
	_ = plain
	tok3 := &encounterToken{ID: "t4"}
	initTokenHP(v, vault.GM(), tok3)
	if tok3.HP != nil {
		t.Fatalf("note-less token got HP: %v", tok3.HP)
	}
}

func TestF2BMapRoundTrip(t *testing.T) {
	_, _, srv, gmToken := f2bEnv(t)
	sid, _ := f2bCreateSession(t, srv, gmToken)
	code, c := f2bPost(t, srv.URL, gmToken, "/api/v1/encounters", map[string]any{
		"session_id": sid, "name": "map", "map": "Assets/Maps/x.webm",
	})
	if code != 200 {
		t.Fatalf("create: %d", code)
	}
	eid, _ := c["uid"].(string)
	if enc, ok := c["encounter"].(map[string]any); !ok || enc["map"] != "Assets/Maps/x.webm" {
		t.Fatalf("create map = %+v", c["encounter"])
	}
	gcode, g := f2bGet(t, srv.URL, gmToken, "/api/v1/sessions/"+sid+"/encounters/"+eid)
	if gcode != 200 {
		t.Fatalf("get: %d", gcode)
	}
	enc, _ := g["encounter"].(map[string]any)
	if enc["map"] != "Assets/Maps/x.webm" {
		t.Fatalf("get map = %v", enc["map"])
	}
	if pcode, _ := f2bPut(t, srv.URL, gmToken, "/api/v1/sessions/"+sid+"/encounters/"+eid, map[string]any{"map": "Assets/Maps/y.webm"}); pcode != 200 {
		t.Fatalf("put map: %d", pcode)
	}
	_, g2 := f2bGet(t, srv.URL, gmToken, "/api/v1/sessions/"+sid+"/encounters/"+eid)
	if enc2, _ := g2["encounter"].(map[string]any); enc2["map"] != "Assets/Maps/y.webm" {
		t.Fatalf("map after put = %v", enc2["map"])
	}
}
