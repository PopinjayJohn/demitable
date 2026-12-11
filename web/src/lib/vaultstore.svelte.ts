// Vault-wide browser data shared by the left sidebar and the center
// surfaces: the projected note list, visibility counts, and the
// needs-attention set. One loader, many readers — the dashboard's old
// private fetch moves here so the sidebar can show campaigns and
// attention from every surface.
import { loadDashboard, DASHBOARD_BUDGET_MS } from "./dashboard";
import type { NoteSummary } from "./api";

class VaultStore {
  notes = $state<NoteSummary[]>([]);
  attention = $state<NoteSummary[]>([]);
  dataSources = $state<string[]>([]);
  counts = $state({ party: 0, gm: 0, owner: 0, private: 0, total: 0 });
  status = $state<string>("idle");
  elapsedMs = $state(0);
  error = $state("");

  get campaigns(): Array<[string, number]> {
    const m = new Map<string, number>();
    for (const n of this.notes) {
      const name = String((n as any).campaign || "No campaign");
      m.set(name, (m.get(name) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }

  get players(): string[] {
    return [...new Set(
      this.notes.map((n) => String((n as any).player ?? "")).filter(Boolean),
    )].sort();
  }

  get characters(): NoteSummary[] {
    return this.notes.filter((n) => String((n as any).type ?? "") === "character");
  }

  /** Vault-relative path for a uid, or null when unknown (notes still
   * loading, or the note is gone). URL building falls back to the uid
   * form until the path is known. */
  pathOf(uid: string | null | undefined): string | null {
    if (!uid) return null;
    const n = this.notes.find((x) => String(x.uid) === String(uid));
    const p = n ? String((n as any).path ?? "") : "";
    return p || null;
  }

  /** Uid for a vault-relative path, with or without its file suffix
   * (URLs never carry one). Exact first, then .md/.markdown
   * completions, each case-insensitively. Null when unknown. */
  uidOf(path: string | null | undefined): string | null {
    if (!path) return null;
    const notes = this.notes;
    const cands = [path, `${path}.md`, `${path}.markdown`];
    for (const c of cands) {
      for (const n of notes) {
        if (String((n as any).path ?? "") === c) return String(n.uid);
      }
    }
    const lowers = cands.map((c) => c.toLowerCase());
    for (const n of notes) {
      const p = String((n as any).path ?? "").toLowerCase();
      if (lowers.includes(p)) return String(n.uid);
    }
    return null;
  }

  get reviewQueue(): NoteSummary[] {
    return this.notes.filter((n) => {
      if (String((n as any).type ?? "") !== "character") return false;
      const w = String((n as any).workflow ?? "");
      return w === "draft" || w === "submitted";
    });
  }

  async load(asPrincipal = "", fetchImpl: typeof fetch = fetch): Promise<void> {
    this.status = "loading";
    this.error = "";
    try {
      const data = await loadDashboard(fetchImpl, DASHBOARD_BUDGET_MS, asPrincipal);
      this.notes = data.notes;
      this.attention = data.attention;
      this.dataSources = data.dataSources ?? [];
      this.counts = data.counts;
      this.elapsedMs = data.elapsedMs;
      this.status = "loaded";
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      this.status = "failed";
    }
  }
}

export const vaultStore = new VaultStore();

