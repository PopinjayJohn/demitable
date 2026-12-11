# Decision index

Every locked decision, in the order it was made. Each is immutable; changing
one means writing a new ADR that supersedes it.

| # | Decision | Status |
|---|---|---|
| [0001](0001-not-a-plugin.md) | Not an Obsidian plugin — a local web application | Accepted |
| [0002](0002-vault-is-gm-only.md) | The vault is GM-only; players access through server projections | Accepted |
| [0003](0003-system-packs.md) | Game systems are declarative YAML packs with a sandboxed formula language | Accepted |
| [0004](0004-phase-1-scope.md) | Phase 1 ships the schema plus one complete system pack, end to end | Accepted |
| [0005](0005-stack.md) | Go server + Svelte SPA, shipped as a single binary | Accepted, amended by 0019–0021 |
| [0006](0006-app-owns-prose.md) | The web app owns prose editing — Obsidian becomes one client, not the host | Accepted, amended by 0021 |
| [0007](0007-first-pack-dnd5e.md) | The first pack is D&D 5e (SRD 5.2), with schema invariants | Accepted |
| [0008](0008-dice-in-the-pack.md) | Dice mechanics live in the pack; the app is the roller | Accepted |
| [0009](0009-player-accounts.md) | Player accounts, character ownership, and a character review workflow | Accepted |
| [0010](0010-network-model.md) | LAN-first networking, designed to survive a VPN without changes | Accepted |
| [0011](0011-pack-distribution.md) | Packs are local files only — no registry, no signing | Accepted |
| [0012](0012-second-pack-blades.md) | The second pack is Blades in the Dark, as a format proof | Accepted |
| [0013](0013-search.md) | Search is literal for names and links, ranked for body text | Accepted |
| [0014](0014-mcp-in-phase-1.md) | An MCP server over the vault ships in phase 1 — now phase 3 | Accepted |
| [0015](0015-write-journal.md) | The server keeps a write journal with revert | Accepted |
| [0016](0016-phase-3-mvp.md) | The tabletop MVP is tokens, fog and initiative — no map editing (was "phase 3", now phase 4) | Accepted |
| [0017](0017-between-sessions-access.md) | Between sessions, players get read-only campaign access and their own sheet | Accepted |
| [0018](0018-transcription.md) | Transcription is pluggable, with a local engine as the default | Accepted |
| [0019](0019-core-and-plugins.md) | The app is a minimal core; every feature ships as a plugin | Accepted |
| [0020](0020-plugin-tiers.md) | Three plugin tiers — compiled-in, WASM, and vault CSS | Accepted |
| [0021](0021-editor.md) | The editor is CodeMirror 6 with block widgets, held to a byte-identical round-trip contract | Accepted, amended 2026-10-22 |
| [0022](0022-symbol-dice.md) | The dice engine supports symbol dice, via tables of faces | Accepted |
| [0023](0023-pack-mechanics-content-in-vault.md) | The pack holds mechanics; the content is vault notes | Accepted |
| [0024](0024-transient-source.md) | The SRD source is transient; the enriched output is a development artefact | Accepted |
| [0025](0025-archive-import.md) | A vault can be populated by importing an archive from a URL | Accepted |
| [0026](0026-asset-delivery.md) | Maps and assets are served by the core, role-scoped, and cached by clients | Accepted |
| [0027](0027-in-document-components.md) | Light-DOM plugin surfaces are opt-in, under an explicit capability | Accepted, amended by 0029 |
| [0029](0029-shadow-dom-isolation.md) | Plugin UI is isolated by shadow DOM, not by a frame | Accepted |
| [0030](0030-sqlite-caches.md) | SQLite holds the derived caches — the search index and live session state | Accepted |
| [0031](0031-internet-exposure.md) | The server may be internet-exposed, behind the GM's own TLS termination | Accepted |
| [0032](0032-scope-discipline.md) | Fifteen things we will not build | Accepted |
| [0033](0033-campaign-and-grants.md) | The campaign dimension, grant sets, and a completed visibility model | Accepted |
| [0034](0034-accessibility-and-localisation.md) | Accessibility and localisation are design constraints, not a later pass | Accepted |
| [0035](0035-secret-callouts.md) | Secrets are `[!secret]` callouts, revealed in realtime | Accepted |
| [0036](0036-community-formats.md) | The community's stat block and admonition formats are the native formats | Accepted |
| [0037](0037-campaign-is-a-note.md) | A campaign is a first-class note | Accepted |
| [0038](0038-seats-and-code-spaces.md) | Two credentials in disjoint code spaces, and principals instead of roles | Accepted |
| [0039](0039-partial-apply.md) | The write-back is a partial apply with per-key conflict reporting | Accepted |
| [0040](0040-frontmatter-field-namespace.md) | The app's frontmatter fields are bare, with a tightened reserved set | Accepted |
| [0041](0041-one-server-one-vault.md) | One server serves one vault, and that vault holds many campaigns | Accepted |
| [0042](0042-formula-context-model.md) | Formulas are evaluated against an explicit, layered scope | Accepted |
| [0043](0043-markdown-processing.md) | Markdown is read in three places, and the write path uses no parser at all | Accepted |
| [0044](0044-segments-and-scales.md) | The core schema expresses segmented tracks and severity scales | Accepted |
| [0045](0045-plugin-abi-and-freeze.md) | The plugin ABI, the capability mapping, and the `api: 1` freeze | Accepted |
| [0046](0046-surface-contract.md) | The app provides the shadow host, and the core renders plugin config | Accepted |
| [0047](0047-query-language.md) | One fixed predicate language for `list_by`, shared by REST and MCP | Accepted |
| [0048](0048-display-chat-and-journals.md) | A display principal, chat as notes, and the rest of the projection's shape | Accepted |
| [0049](0049-frontmatter-io-contract.md) | What a frontmatter write must preserve, measured against the corpus | Accepted |
| [0050](0050-schema-gaps-found-by-writing-a-campaign.md) | The schema needs a discovery state, a reserved-layer visibility, and an honest field list | Accepted |
| [0051](0051-threat-model-and-not-defended-list.md) | The threat model, the not-defended list, and the derived phase-1 exposure checklist | Accepted |
| [0052](0052-the-projection-consequences-belong-in-the-ui.md) | The projection's consequences belong in the UI | Accepted |
| [0053](0053-the-renderer-renders-constructs-not-documents.md) | The renderer renders constructs, not documents | Accepted |
| [0054](0054-the-search-index-measured.md) | The search index, measured — headings, columns, and content fences | Accepted, amended by 0061 |
| [0055](0055-the-watcher-and-the-index-measured.md) | The watcher and the index, measured — and one criterion that fails | Accepted |
| [0056](0056-the-plugin-manifest-and-the-api-1-freeze.md) | The plugin manifest, the capability kinds, and the `api: 1` freeze | Accepted |
| [0057](0057-the-visibility-model-computes-audiences.md) | The visibility model computes audiences, not rule verdicts | Accepted |
| [0058](0058-structured-logging-and-the-audit-log.md) | Structured logging with `log/slog`, and a separate audit log | Accepted |
| [0059](0059-the-phase-map-is-re-cut.md) | The phase map is re-cut — four phases become five, and 1.5 is abolished | Accepted |
| [0060](0060-the-binary-has-no-size-limit.md) | The binary has no size limit — the invariant is one file with no runtime dependencies | Accepted |
| [0061](0061-adr-0054-measurement-amended.md) | The ADR-0054 §5 measurement, corrected — max swing 103.96%, count 3 | Accepted |
| [0062](0062-samesite-lax-for-the-session-cookie.md) | The session cookie is SameSite=Lax, not Strict | Accepted |
| [0063](0063-webkit-red-with-reason-f2-gated.md) | F0 closes with WebKit red-with-reason; F2 surfaces wait for green | Accepted |
| [0064](0064-the-ui-reads-audiences-not-ordered-rules.md) | The UI reads audiences, not ordered rules (amends ADR-0052) | Accepted |
| [0065](0065-un-reveal-revokes-audience.md) | Un-reveal revokes a revealed audience, it does not erase the broadcast (amends ADR-0035) | Accepted |
| [0066](0066-campaign-fields-inherit-note-audience.md) | Campaign-declared fields inherit the note's audience (amends ADR-0033) | Accepted |
| [0067](0067-owner-or-gm-may-change-visibility.md) | Only the GM or the note's owner may change visibility or ownership | Accepted |
| [0068](0068-battle-map-renderer.md) | The battle map renders with PixiJS; theatre of the mind stays DOM | Accepted |
| [0069](0069-token-hp-is-live-state.md) | Token hit points are live session state, editable under the move gate | Accepted |
| [0070](0070-prep-encounters-without-session.md) | GM prep encounters live outside any session | Accepted |
| [0071](0071-data-source-folders.md) | Vault-configured data-source folders are campaign-agnostic | Accepted |

## The shape of the decisions

They cluster into six themes:

**Shape of the product** — 0001, 0005, 0006. A local web app in Go and
Svelte, shipped as one binary, that owns the editing surface and treats
Obsidian as a peer client of the file format rather than the host.

**The architecture** — 0019, 0020, 0027, 0029. The app is a minimal core
with every feature delivered as a plugin, in one of three tiers: compiled-in
Go, sandboxed WASM on wazero, or vault CSS. The core never hands a plugin
the vault. Plugin UI is isolated by a **shadow root** — a frame was never a
security boundary, only a style and layout one — and mounting in light DOM
is an explicit, per-plugin grant. **Verified empirically**, including native
drag-and-drop across the boundary
([`shadow-dom-verification.md`](../shadow-dom-verification.md)).

**Trust and access** — 0002, 0009, 0010, 0014, 0017, 0026, 0031. The vault never
leaves the GM's machine. Players reach the campaign through server-side
projections, authenticated by local accounts, over a LAN or the internet, with
an opt-in MCP endpoint as a separate, token-gated read surface — and with
read-only access to their own view of the world between sessions. Attachments
follow the same rules as the notes that reference them. The server may be
internet-exposed behind the GM's own TLS termination, which makes the import
endpoint's SSRF defence mandatory and the backup story essential.

**The data model** — 0003, 0007, 0012, 0015, 0022, 0023, 0024, 0030. Systems
are YAML packs with sandboxed formula languages; the first pack is 5e, the
second is Blades, and schema invariants stop the format inheriting either
one's shape. The pack holds mechanics and the shape of content; the content
itself is vault notes, built from a transient source corpus by a
deterministic pipeline. Dice carry payloads, not just numbers. Every
app-initiated write is journalled and revertible. SQLite holds the two
**derived caches** — the FTS5 search index and the live session state — both
outside the vault, because they can be rebuilt from it.

**Distribution** — 0011, 0024, 0025. There is no registry we operate. Packs
ship in the binary; content arrives as an archive imported from a URL. The
SRD corpus is a development input, never shipped. Because imported archives
can carry code, the formula sandbox is load-bearing rather than merely
prudent, and an import warns before installing plugins.

**Craft** — 0008, 0013, 0016, 0018, 0021. Dice are pack-defined mechanics the
app actually rolls. Search is literal for names and ranked for prose. The
tabletop does tokens, fog and initiative, and does not edit maps.
Transcription is pluggable with a local default. The editor is CodeMirror 6
with block widgets, held to byte-identical round-trip — a change forced by
measurement, since no markdown library can re-serialize byte-identically.

**The blocking decisions** — 0042…0047, all settled before phase 1 starts:
the formula language's layered scope; the three markdown readers and the
parser-free write path; pools and tracks, flags and scales in the core schema;
the plugin ABI, the capability mapping and the `api: 1` freeze; the shadow
host contract and the config UI; and one query language shared by REST and
MCP.

**Scope** — 0004, 0032. Phase 1 proves the schema with one pack end to end,
and the whole thing ends with a real campaign. Fifteen things are explicitly
out of bounds, so that a proposal to add one has to argue against a recorded
decision rather than against nothing.

## The three-layer split

The decisions stack into a consistent shape, and it is worth stating plainly
because it is the spine of the whole design:

| Layer | What | Where | Decided in |
|---|---|---|---|
| **The application** | A minimal core plus plugins | the binary | 0019, 0020 |
| **The system** | Mechanics and the shape of content | `packs/*.yaml` | 0003, 0023 |
| **The content** | The actual entities — classes, monsters, spells | vault notes | 0023 |

Each layer is data or plugins rather than code, and each is replaceable
without touching the layer above it. A new ruleset is a pack. A new monster
is a note. A new feature is a plugin.

## Research findings

Three research passes are indexed as issues, with the full reports in
`docs/research/`:

| Report | Index | Covers |
|---|---|---|
| Player and GM needs | [#18](https://github.com/PopinjayJohn/demitable/issues/18) | 16 gaps in the player and GM experience |
| Implementation risks | [#36](https://github.com/PopinjayJohn/demitable/issues/36) | The stack, measured |
| Adversarial review | [#37](https://github.com/PopinjayJohn/demitable/issues/37) | Contradictions, undecided decisions, untestable criteria |
| Shadow-DOM harness | [#32](https://github.com/PopinjayJohn/demitable/issues/32) | The empirical basis for ADR-0029 |

## A note on the plugin trust model

Three decisions interact, and they are worth reading together because the
naive reading gets it wrong:

- **0020** — a WASM plugin's *logic* is sandboxed: no network, no filesystem,
  capabilities only.
- **0029** — a plugin's *UI* is not sandboxed. It runs in the app's document,
  so it has the app's privileges. What it gets is **style and layout
  isolation** — a shadow root — not security.
- **0027** — `dom.inline` opts a plugin into the app's own styles and
  layout. It is a *placement* grant, not a privilege grant.

The split, stated once:

> **A plugin's logic is sandboxed. A plugin's UI is trusted.**

A same-origin iframe was never a security boundary either — it isolated
styles and layout while breaking keyboard, IME, clipboard and drag-and-drop
across the boundary. Dropping it bought back native interaction, which is
what a virtual tabletop needs.

## A note on privacy

Three decisions touch it, and they should be read together:

- **0002** — the vault is GM-only; players get projections.
- **0014** — the MCP endpoint is off by default and token-gated, and
  connecting a model means the campaign leaves the machine.
- **0018** — transcription is local by default and never implicitly remote.

The project's stance is the same in all three: **local by default, and never
silently remote.** Anything that sends data outward is opt-in, says so at the
moment of being enabled, and is easy to turn off.
