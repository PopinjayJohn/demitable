package main

import (
	"testing"
)

// Prep encounters (ADR-0070): a GM works the board with no session; every
// sessionless encounter route refuses non-GMs outright.
func TestPrepEncounterGMOnly(t *testing.T) {
	_, _, srv, gmToken := f2bEnv(t)
	sid, joinCode := f2bCreateSession(t, srv, gmToken)
	f2bAddSeat(t, srv, gmToken, sid, "guest", "", "")
	seatTok := mustSeatToken(t, srv, sid, joinCode)

	// GM creates with no session anywhere: body, query, or path.
	code, c := f2bPost(t, srv.URL, gmToken, "/api/v1/encounters", map[string]any{"name": "prep"})
	if code != 200 {
		t.Fatalf("gm prep create: %d %+v", code, c)
	}
	enc, _ := c["encounter"].(map[string]any)
	eid, _ := enc["uid"].(string)
	if eid == "" {
		eid, _ = c["uid"].(string)
	}
	if eid == "" {
		t.Fatalf("no eid: %+v", c)
	}

	// Non-GMs cannot create, list, read, move or heal prep encounters.
	if code, _ := f2bPost(t, srv.URL, seatTok, "/api/v1/encounters", map[string]any{"name": "x"}); code == 200 {
		t.Fatal("seat created a prep encounter")
	}
	if code, _ := f2bPost(t, srv.URL, "", "/api/v1/encounters", map[string]any{"name": "x"}); code == 200 {
		t.Fatal("anonymous created a prep encounter")
	}
	if code, _ := f2bGet(t, srv.URL, seatTok, "/api/v1/encounters"); code == 200 {
		t.Fatal("seat listed prep encounters")
	}
	if code, _ := f2bGet(t, srv.URL, "", "/api/v1/encounters"); code == 200 {
		t.Fatal("anonymous listed prep encounters")
	}
	prepMove := "/api/v1/encounters/" + eid + "/tokens/t1/move"
	if code, _ := f2bPost(t, srv.URL, seatTok, prepMove, map[string]any{"x": 1}); code == 200 {
		t.Fatal("seat moved on a prep encounter")
	}
	if code, _ := f2bPost(t, srv.URL, "", prepMove, map[string]any{"hp": 1}); code == 200 {
		t.Fatal("anonymous healed on a prep encounter")
	}

	// GM round-trips the whole prep flow sessionless.
	if code, _ := f2bGet(t, srv.URL, gmToken, "/api/v1/encounters"); code != 200 {
		t.Fatalf("gm prep list: %d", code)
	} else {
		_, body := f2bGet(t, srv.URL, gmToken, "/api/v1/encounters/"+eid)
		_ = body
	}
	if code, _ := f2bGet(t, srv.URL, gmToken, "/api/v1/encounters/"+eid); code != 200 {
		t.Fatalf("gm prep get: %d", code)
	}
	if code, _ := f2bPost(t, srv.URL, gmToken, "/api/v1/encounters/"+eid+"/tokens",
		map[string]any{"tokens": []any{map[string]any{"id": "t1", "x": 0, "y": 0}}}); code != 200 {
		t.Fatalf("gm prep add token: %d", code)
	}
	if code, _ := f2bPost(t, srv.URL, gmToken, prepMove, map[string]any{"x": 5, "hp": 12}); code != 200 {
		t.Fatalf("gm prep move+hp: %d", code)
	}
	if code, _ := f2bPut(t, srv.URL, gmToken, "/api/v1/encounters/"+eid, map[string]any{"map": "Assets/Maps/x.webm"}); code != 200 {
		t.Fatalf("gm prep update: %d", code)
	}

	// A bogus session still 404s: prep did not loosen session scoping.
	if code, _ := f2bPost(t, srv.URL, gmToken, "/api/v1/encounters",
		map[string]any{"session_id": "nope", "name": "x"}); code != 404 {
		t.Fatalf("bogus session create: got %d, want 404", code)
	}
}
