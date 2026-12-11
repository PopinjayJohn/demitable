# ADR-0071: Vault-configured data-source folders are campaign-agnostic

- **Status:** Accepted
- **Date:** 2026-12-11
- **Amends:** none (extends the audience model of ADR-0057; orienting
  decision ADR-0040's reserved set is untouched)
- **Evidence:** hostile tests `TestVisibleDataSources` (anonymous still
  denied; `gm`-only and draft notes under a source stay hidden;
  display excluded; `owner`/`discovered` unchanged) and
  `TestNormalizeDataSources` (`..`, absolute and empty entries dropped)
  in `internal/vault/datasource_test.go`, each FAIL-probed.

## Context

Reference material — the mirrored SRD (`rules/`, `compendium/`) and the
DM's own house rules — belongs to no campaign by design, and the wiki
groups it under "no campaign". Two things then hide it at the table:

1. The client campaign filter drops every "no campaign" note the moment
   a campaign is active.
2. The server never shows a `party` note with no campaign to anyone but
   the GM, so house rules marked `party` in those folders are
   GM-only in practice.

The DM needs to designate folders as data sources whose content stays
available regardless of the active campaign.

## Decision

**The vault config names data-source folders; notes under them are
evaluated without the campaign-membership requirement.**

- `.demitable/config.yaml` gains `data_sources`: vault-relative
  directories, e.g. `["rules", "compendium"]`. Matching is by path
  prefix on slash-separated vault paths with a segment boundary, so
  `rules` matches `rules/skills.md` and never `ruleset/x.md`.
  Entries are normalised at load: trimmed, de-slashed, case-preserved;
  empty, absolute and `..`-escaping entries are dropped, never
  repaired.
- In `Visible`, a note under a source folder whose (defaulted)
  visibility is `party` is visible to any authenticated principal with
  an identity (`p.ID != ""`) other than display: accounts and seats of
  every campaign. The display principal keeps exactly its ADR-0048
  audience (party content of its own campaign); the shared screen does
  not gain reference shelves without its own decision. `private`,
  `owner`, `discovered`, `gm` and draft/submitted notes are unchanged:
  sources satisfy the *campaign* requirement, never identity, grant,
  workflow or deny rules.
- `public` notes behave exactly as before (they never needed a
  campaign). No note becomes visible to anonymous callers through
  sources.
- The projection (`Project`) applies the same rule to the fields it
  gates on visibility, through the same code path — there is one
  audience computation, not two.
- Technically the audience now depends on vault configuration, so
  `Visible` and `Project` become `*Vault` methods reading
  `Vault.DataSources`. The package-level functions remain, with empty
  sources, for callers with no vault in scope (tests, plugins without
  configuration) — their behaviour is byte-identical to before.
- The notes list response carries `data_sources` so the client can
  apply the same exception to its campaign filter without fetching
  anything extra. Client filtering never widens anything: the server
  already refused what the caller may not see.

## Consequences

**Good:**

- The DM sets two folder names once and the whole table — every
  campaign, every seat — keeps the rules shelf open. House rules
  marked `party` in those folders work as the DM meant.
- GM-only material inside a source folder (a trap statblock marked
  `gm`, a draft rewrite) stays hidden by the untouched rules. The
  widening is exactly one requirement lifted, for two visibilities,
  for authenticated principals.

**Bad:**

- A `party` note filed under a source folder by accident is visible to
  every player in every campaign. The mitigation is the same as for
  `public`: the folder is the claim, and the DM owns the config. The
  attention rule for missing campaigns (dashboard) still flags
  campaign-less notes outside sources.
- Display does not see source shelves; if the table wants the rules on
  the shared screen, that is a separate display-audience decision.
