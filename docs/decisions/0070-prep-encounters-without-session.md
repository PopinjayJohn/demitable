# ADR-0070: GM prep encounters live outside any session

- **Status:** Accepted
- **Date:** 2026-12-11
- **Amends:** none (extends the token intent endpoint family; auth model unchanged for sessions)
- **Evidence:** VTT prep flow; hostile tests
  `TestPrepEncounterGMOnly` (seat/anonymous create, list, get, move and
  HP on a sessionless encounter → 403/401; GM round-trips all of them)
  in `cmd/demitable/f2b_hp_test.go`, each FAIL-probed.

## Context

Every encounter route takes a session, and creation rejects a missing
one ("session required"). A GM who wants to lay out next week's fight —
map, tokens, HP, sight lines — must therefore start a live session
first, minting join codes and opening the table to seats before the
board is ready. The VTT's own picker could not offer "new encounter"
without a session for the same reason.

## Decision

**Encounters with no session are a GM-only prep area.**

- `POST /api/v1/encounters` with no session (body or query) creates an
  encounter stored under the empty session id. The GM-only rule on
  creation is unchanged; only the "session required" rejection is
  lifted for the GM.
- Outside any session, **every** encounter route (list, get, update,
  move, add-token, fog, initiative, turn/round advance) requires the GM.
  One shared gate, next to the per-handler gates, not instead of them:
  session-scoped calls keep the fog, ownership and turn checks exactly
  as they are (ADR-0069).
- The session store already scopes reads by row: `GetEncounterState`
  with an empty session id returns the row without cross-session
  leakage, and `ListEncounters("")` returns exactly the prep rows.
  `CreateEncounter` skips the session-existence check only when no
  session was given.
- Seats, display and anonymous callers see no change: without a session
  they are refused outright (403), exactly as the sessionless get
  handler already refused them. No note becomes more visible to anyone:
  the projection is untouched.

## Consequences

**Good:**

- The DM preps on the same board the table will play on — same map,
  same tokens, same HP steppers — then starts a session when the board
  is ready. No second tool, no export step, no throwaway live session.
- The client drops its session precondition: the encounter picker and
  the board work sessionless, and the session-scoped URLs take over
  unchanged once a session starts.

**Bad:**

- Prep encounters are invisible to list calls with a session id, and
  session encounters invisible without one. Moving a prepped encounter
  *into* a session is a copy the GM does by hand (create + re-drop) —
  there is deliberately no "attach" call that could smuggle a live
  encounter's audience across the boundary.
