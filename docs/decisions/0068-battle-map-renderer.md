# ADR-0068: The battle map renders with PixiJS; theatre of the mind stays DOM

- **Status:** Accepted
- **Date:** 2026-11-21
- **Amends:** none (new renderer decision; constrains nothing already decided — the trust boundary, the projection, and the session contract are untouched)
- **Evidence:** renderer investigation 2026-11-21: PixiJS v8 measured at
  +552,817 B raw / +159,440 B gzip for a battle-map-shaped entry
  (Application + sprite + 200-particle container + pan/zoom + one filter,
  `vite@8.3.8`, `pixi.js@8.23.0`; scaffolded in `/tmp/pixi-measure`,
  commands recorded in the investigation report); v8 canvas fallback
  confirmed in `autoDetectRenderer` (WebGL → WebGPU → canvas) with the
  caveat that filters are WebGL-only; jsdom boot failure confirmed
  (`getContext()` returns null, so renderer code is e2e-covered, never
  unit-covered)

## Context

The tabletop is a DOM board: absolutely-positioned token divs on a CSS
grid, HTML5 drag-and-drop, a 1 Hz poll. It has no pan or zoom, no touch
path (HTML5 DnD has none), no fog rendering, and no map images. The
product direction changed underneath it: animated maps with effects,
a split between a theatre-of-the-mind mode and a gridded battle map,
and mobile-first throughout (investigation brief, 2026-11-21).

The phase-4 contract the board must keep did not change: tokens,
fog of war, initiative, the shared dice log (phase-4-plan §F2c), with
fog meaning access control first (a seat never sees what it may not
see) and visuals second. Tokens are intents; the server is authoritative.

## Decision

**The battle map is a PixiJS v8 scene. Theatre of the mind is DOM.**

1. **PixiJS v8 renders the gridded battle map** — video/texture map
   loops, GPU particle weather and drifting fog, light falloff, and
   pinch/pan/zoom token dragging. WebGL is primary; v8's canvas
   auto-fallback covers WebGL-less clients.
2. **Theatre of the mind stays DOM and CSS** — scene art, portraits,
   narration, mood-driven music, the shared display. It uses the same
   session, encounter, fog and dice pipeline as the battle map; only
   the presentation differs. No new dependency, still unit-testable,
   still accessible.
3. **The renderer is presentation-only.** It speaks the existing
   intent endpoints (token place/move/hide, initiative advance, roll
   with shared log) and renders only what the projection serves. A
   renderer swap can no more widen visibility than the DOM board could:
   the trust boundary does not move.
4. **Renderer code is e2e-covered, not unit-covered.** jsdom has no 2D
   or WebGL context, so PixiJS cannot boot in the vitest harness. The
   Playwright + Xvfb matrix that already gates the shadow host covers
   the scene instead: boot, pan/zoom, token drag round-trip, fog hide.
   This is a deliberate, named exception to the unit-test standard, and
   it ends at the renderer seam — projection, validation and protocol
   stay in unit-tested Go and TS.
5. **Effects degrade; play does not.** Filters and shaders are
   WebGL-only and are skipped on the canvas fallback. Core play —
   tokens, fog hiding, initiative, rolls — must work identically on
   the fallback. The ticker pauses when the tab is hidden or the
   surface unmounted, and `prefers-reduced-motion` disables ambient
   animation (the token layer already honours it).
6. **Input is Pointer Events everywhere on the board.** This is what
   makes the table touch-capable; HTML5 drag-and-drop does not get a
   touch path. Keyboard-operable tokens stay (the DOM board's one
   accessibility win that canvas must not lose — tokens remain
   focusable with arrow-key movement).
7. **Animated map loops need video MIME types.** The asset endpoint
   serves range requests but maps no video content type (mp4/webm fall
   through to `application/octet-stream`, which browsers will not
   play). The MIME addition rides with the renderer work, not before it.

## Consequences

**Good:**

- Animated maps, weather, fog drift and lighting become possible at
  phone-GPU frame rates — the workload PixiJS exists for, measured
  rather than assumed.
- The DOM board's strengths are kept where they matter: theatre mode
  stays cheap, accessible and unit-tested, and the shared session,
  encounter, fog and dice machinery is renderer-agnostic, so the two
  modes cannot drift apart at the trust boundary.
- The canvas fallback keeps WebGL-less clients (old devices, locked-
  down VMs, software-GL test runners) on a working, if plainer, table.

**Bad:**

- The JS bundle grows by ~160 KB gzip (measured 159,440 B on a minimal
  entry; the real scene will be larger). ADR-0060 requires the size to
  be reported, not gated — this ADR is that report, and the spike must
  re-measure the real scene.
- Renderer behaviour leaves the unit-test suite for the e2e matrix,
  which is slower and flakier by nature. A fog or drag regression that
  unit tests would catch in seconds now needs a browser run.
- A WebGL dependency on a local-first app: a client whose GPU blocklist
  hits all three backends gets no board at all. The fallback covers
  two of three; the residual risk is accepted and named here.

## Alternatives considered

- **Canvas2D hand-rolled:** zero bytes, full control, same jsdom hole
  as PixiJS — all of the testing cost with none of the effects
  (lighting becomes hand-drawn gradients, particles manual). Rejected:
  strictly dominated for this workload.
- **Phaser:** a real-time game loop with physics for an arcade
  paradigm; the table is turn-based and deliberately polls at ≤1 Hz.
  Rejected: forced complexity against the app's model.
- **Three.js:** nobody asked for 3D.
- **SVG/DOM for both modes (the pre-investigation recommendation):**
  correct for a static board, wrong for animated maps — hundreds of
  per-frame DOM particles will eat a phone battery, and DOM fog
  gradients cannot do shader falloff. Kept for theatre mode, where
  those workloads do not exist.

## Revisit triggers

This decision is revisited — by a new ADR, never an edit — if any of
these becomes true: sprite counts grow past what the canvas fallback
handles and WebGL-less clients lose core play (not effects); a
measured frame-rate bound fails on the named device class and the
cause is the renderer rather than the scene; or the e2e matrix proves
unable to hold the renderer's behaviour and the exceptions in §4
outweigh the effects in §1. The spike that follows this ADR must
produce the first frame-time numbers and the first green e2e render
pass; without them the decision has evidence of cost but not of
fitness.
