// Shared campaign-filter predicate.
//
// The sidebar's CAMPAIGNS list and the vault explorer both narrow the
// note set by the active campaign. The predicate is deliberately a single
// function so the two surfaces can never drift into different wordings:
// `null` (or any falsy value) means "all campaigns", otherwise a note
// matches when its campaign (defaulting to "No campaign") equals the
// filter exactly.
import type { NoteSummary } from "./api";

export type CampaignFilter = string | null | undefined;

export function campaignOf(note: unknown): string {
  return String((note as any)?.campaign || "No campaign");
}

// Whether a note's vault-relative path sits inside one of the
// data-source folders (ADR-0071). Segment-boundary match, mirroring
// the server: "rules" covers "rules/skills.md", never "ruleset/x.md".
export function inDataSources(note: unknown, sources: readonly string[] | undefined | null): boolean {
  if (!sources || sources.length === 0) return false;
  const p = String((note as any)?.path ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!p) return false;
  for (const raw of sources) {
    const d = String(raw ?? "").trim().replace(/^\/+|\/+$/g, "");
    if (!d) continue;
    if (p === d || p.startsWith(d + "/")) return true;
  }
  return false;
}

export function campaignMatches(note: unknown, filter: CampaignFilter, sources?: readonly string[] | null): boolean {
  if (!filter) return true;
  if (campaignOf(note) === filter) return true;
  // Data-source shelf (ADR-0071): reference folders stay available
  // regardless of the active campaign. Filtering never widens anything:
  // the server already refused what the caller may not see.
  return inDataSources(note, sources);
}

// Array form, for callers that want the filtered set directly.
export function filterByCampaign<T = NoteSummary>(notes: readonly T[], filter: CampaignFilter, sources?: readonly string[] | null): T[] {
  return (notes ?? []).filter((n) => campaignMatches(n, filter, sources));
}
