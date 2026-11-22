# ADR-0069: Token hit points are live session state, editable under the move gate

- **Status:** Accepted
- **Date:** 2026-11-21
- **Amends:** none (extends the token intent endpoint; auth model unchanged)
- **Evidence:** VTT build, decision 4 of the 2026-11-21 VTT scoping
  (inline HP steppers on the board); hostile tests
  `TestTokenHPRequiresSameGateAsMove` (seat edits another seat's
  token → 403), `TestTokenHPRejectsNonNumber` (string HP → 400),
  `TestTokenHPInitialisesFromVisibleNote` (GM drags Guard → 11;
  seat drags own character → sheet value; hidden note → empty)
  in `cmd/demitable/f2b_encounter_test.go`, each FAIL-probed.

## Context

Hit points currently live in exactly one place: the vault note's
`data.hp` — a static maximum. Live HP (damage taken, healing done) has
nowhere to live, so the board cannot show or change it. The VTT needs
inline HP steppers on tokens (VTT scoping decision 4), and those
steppers need an intent the server understands.

## Decision

**Current HP lives on the token, in session state, under the same gate
as movement.**

- `encounterToken` gains `hp` (a JSON number when set, absent
  otherwise). No `max_hp` is stored server-side.
- `PATCH .../tokens/{tid}` (and the move aliases) accept `hp` alongside
  `x`/`y`. The authorization is identical to a move, with no new
  bypass and no new principal: fog visibility first, then the
  seat-ownership check, then the turn-legality check when initiative is
  present. A request that fails any of them fails the same way whether
  it carries coordinates, hit points, or both.
- `hp` must be a JSON number; anything else is a 400. No clamping:
  0 means down, negative means dying — display semantics, not storage
  semantics. NaN and Infinity cannot arrive in JSON.
- On token creation from a note, `hp` initialises from that note's
  `data.hp` **when the creating principal may see the note**; otherwise
  it starts empty. The value never writes back to the vault: live
  state is session state (F2b snapshot rule), and the vault note keeps
  the maximum.
- The maximum shown on a bar comes from the linked note's projected
  `data.hp`, resolved client-side from content the caller is already
  entitled to see. It is a display input, never a decision input: no
  rule (death, unconsciousness, defeat) reads it server-side.

This is a narrowing story told honestly: every principal that could
move a token before can now also set its HP, and nobody new can do
either. The fog check runs first, so a seat cannot learn HP through a
token it may not see — the `assetVisible` discipline (projected view
only, ADR-0057) applies unchanged.

## Consequences

**Good:**

- The board can show and change live HP without touching the vault,
  the projection, or the write journal. Damage, healing and death
  saves stay client-presented and server-stored, with the same
  audience that already governs the token.
- No new endpoint, no new credential, no new principal kind. The
  audit and rate-limit posture of the token path is inherited whole.

**Bad:**

- Two sources of truth for "how hurt": the token's live `hp` and the
  note's static `data.hp`. They agree at creation and diverge
  thereafter, by design — but a GM reading the note mid-fight sees the
  maximum, not the wound. The board must always render the token's
  value where both exist.
- Max HP is client-derived. A client that cannot see the linked note
  shows no bar rather than a wrong one; that is fail-closed and
  intended, but it means bars disappear exactly where information is
  thinnest.
