// Shared UI state for the global frame (header + sidebar + center +
// contextual rail + footer). Center surfaces publish their right-rail
// content as a snippet so context stays local to the surface that owns
// the data; the frame only decides where it renders.
import type { Snippet } from "svelte";
import { buildRoute, parseRoute } from "./router";
import { vaultStore } from "./vaultstore.svelte";

export type Group = "wiki" | "vtt" | "creator";
export type WikiView = "home" | "explorer" | "viewer" | "editor" | "player" | "chat";
export type Surface = "dashboard" | "editor" | "characters" | "player" | "tabletop" | "chat";
export type Proof = "none" | "greyscale" | "flat-hue" | "protanopia" | "deuteranopia" | "tritanopia";

function storedBool(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

function loadSections(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem("demitable:sections");
    if (raw) return JSON.parse(raw) as Record<string, boolean>;
  } catch { /* ignore */ }
  return {};
}

class AppState {
  group: Group = $state<Group>("wiki");
  wikiView: WikiView = $state<WikiView>("home");
  // Where the editor was opened from (null until first entry).
  previousWikiView: WikiView | null = $state(null);
  theme: "light" | "dark" = $state("light");
  proof: Proof = $state("none");
  selectedUid: string | null = $state(null);
  /** Folder path awaiting uid resolution (deep link before notes load). */
  pendingNotePath: string | null = $state(null);
  selectedCharacterUid: string | null = $state(null);
  /** Campaign filter for the wiki browser. Null = all campaigns. */
  campaignFilter: string | null = $state(null);
  /** Vault path-prefix filter, set from breadcrumbs. Null = whole vault. */
  pathFilter: string | null = $state(null);
  playerEye = $state(false);
  /** The account id the GM is borrowing eyes from. Empty = no target. */
  eyeTarget = $state("");
  showInspector = $state(true);
  showJournal = $state(false);
  showSessionJournal = $state(false);
  sessionId = $state("");
  encounterId = $state("");
  displayMode = $state(false);

  // Frame chrome state.
  sidebarCollapsed = $state(storedBool("demitable:sidebar", false));
  railPinned = $state(storedBool("demitable:rail", true));
  /** Collapsed sidebar sections by id. Persisted on toggle. */
  sidebarSections: Record<string, boolean> = $state(loadSections());

  // Right-rail content published by the active center surface.
  // Null means the view has no context: the rail collapses.
  rail: Snippet | null = $state(null);

  // Footer status, written by the owners of each fact.
  wsConnected = $state(false);
  saveStatus = $state("idle");
  diceLog: any[] = $state([]);
  rollStatus = $state("");

  toggleSidebar() {
    this.sidebarCollapsed = !this.sidebarCollapsed;
    try {
      localStorage.setItem("demitable:sidebar", this.sidebarCollapsed ? "1" : "0");
    } catch { /* ignore */ }
  }

  /** Compat mapping for the pre-frame surface ids. */
  get surface(): Surface {
    if (this.group === "vtt") return "tabletop";
    if (this.group === "creator") return "characters";
    if (this.wikiView === "explorer" || this.wikiView === "home" || this.wikiView === "viewer") return "dashboard";
    if (this.wikiView === "editor") return "editor";
    if (this.wikiView === "player") return "player";
    return "chat";
  }

  go(group: Group, view?: WikiView) {
    if (group === "wiki" && view === "editor" && this.group === "wiki" && this.wikiView !== "editor") {
      // Remember where the editor was opened from so its Back button
      // returns to the previous page instead of always landing on the
      // viewer. Only wiki views are tracked; anything else falls back
      // to the viewer.
      this.previousWikiView = this.wikiView;
    }
    this.group = group;
    if (group === "wiki" && view) this.wikiView = view;
    pushRoute();
  }

  /** Follow a link to a note: like go(), but for staying in (or
   * entering) the viewer. Pushes so the browser Back button walks
   * back through followed links; plain selection (explorer rows,
   * auto-select, deep-link resolution) keeps replacing instead. */
  openNote(uid: string | null) {
    this.selectedUid = uid;
    this.pendingNotePath = null;
    pushRoute();
  }
}

export const appState = new AppState();

// --- URL history -----------------------------------------------------------
// Every page is its own URL (history API), so the browser back and
// forward buttons work and pages are deep-linkable. go() pushes a new
// entry, as does openNote() for followed links; other selection changes
// (explorer rows, auto-select, deep-link resolution) replace the current
// entry so background syncs do not flood the history.

function currentRouteURL(): string {
  // Folder path when known (canonical shareable form), uid form until
  // the notes load, plain view when no note is open. The uid form
  // doubles as the legacy redirect: it resolves to the path URL as
  // soon as the store can map it.
  const path = vaultStore.pathOf(appState.selectedUid);
  return buildRoute(appState.group, appState.wikiView, appState.selectedUid, path);
}

function writeRoute(replace: boolean) {
  try {
    const url = currentRouteURL();
    if (url === location.pathname + location.search) return;
    if (replace) history.replaceState(null, "", url);
    else history.pushState(null, "", url);
  } catch {
    // Non-browser contexts (tests without a location) stay on in-memory state.
  }
}

function pushRoute() {
  writeRoute(false);
}

/** Replace the current history entry with the current state. No-op when already in sync. */
export function replaceRoute() {
  writeRoute(true);
}

/** Apply a parsed location to the navigation state. Unknown paths fall back to home. */
export function applyRoute(pathname: string, search: string) {
  const r = parseRoute(pathname, search);
  if (!r) {
    appState.group = "wiki";
    appState.wikiView = "home";
    appState.selectedUid = null;
    appState.pendingNotePath = null;
    try {
      history.replaceState(null, "", "/");
    } catch { /* ignore */ }
    return;
  }
  appState.group = r.group;
  if (r.view) appState.wikiView = r.view;
  if (r.notePath) {
    // Folder link: resolve to a uid once the notes are in. The viewer
    // shows its empty state until then, never a wrong page.
    appState.selectedUid = vaultStore.uidOf(r.notePath);
    appState.pendingNotePath = appState.selectedUid ? null : r.notePath;
  } else {
    appState.selectedUid = r.noteUid;
    appState.pendingNotePath = null;
  }
}

// Pick up a deep link on load. Unknown paths are normalised to "/".
try {
  if (typeof window !== "undefined" && typeof location !== "undefined") {
    const r = parseRoute(location.pathname, location.search);
    if (r) {
      appState.group = r.group;
      if (r.view) appState.wikiView = r.view;
      if (r.notePath) {
        appState.selectedUid = vaultStore.uidOf(r.notePath);
        appState.pendingNotePath = appState.selectedUid ? null : r.notePath;
      } else {
        appState.selectedUid = r.noteUid;
      }
    } else if (location.pathname !== "/") {
      history.replaceState(null, "", "/");
    }
  }
} catch {
  // Non-browser contexts keep the in-memory defaults.
}

export function applyThemeProof() {
  try {
    document.documentElement.dataset.theme = appState.theme === "dark" ? "dark" : "light";
    if (appState.proof === "none") delete document.documentElement.dataset.proof;
    else document.documentElement.dataset.proof = appState.proof;
    const app = document.getElementById("app");
    if (app) {
      if (appState.proof === "none") app.removeAttribute("data-proof");
      else app.setAttribute("data-proof", appState.proof);
    }
  } catch { /* ignore */ }
}

// GM-only blocks in a markdown source: [!secret] callouts, ad-secret fences,
// gm:true statblocks. The block id is the ^id on any line of the block
// (conventionally the last); without one an s1, s2… fallback is used.
export interface SecretRef { id: string; label: string; }
export function findSecrets(src: string): SecretRef[] {
  const out: SecretRef[] = [];
  const lines = src.split("\n");
  let n = 0;
  const isQuote = (t: string) => /^\s*>/.test(t);
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    const m = t.match(/^\s*(?:>\s*)?\[!(secret[^\]]*)\]/i) || t.match(/```ad-secret/i) || (t.match(/```statblock/i) && /gm\s*:\s*true/i.test(src)) || (t.startsWith("```") && /secret/i.test(t));
    if (!m) continue;
    // Scan the whole block for a ^blockid: the rest of a callout, or
    // the rest of the fence.
    let id = "";
    const fenced = t.startsWith("```");
    for (let j = i; j < lines.length; j++) {
      if (j > i) {
        if (fenced && /^\s*```/.test(lines[j])) break;
        if (!fenced && !isQuote(lines[j].trim()) && lines[j].trim() !== "") break;
      }
      const idm = lines[j].match(/\^([\w-]+)/);
      if (idm) { id = idm[1]; break; }
    }
    out.push({ id: id || `s${++n}`, label: typeof (m as any)?.[1] === "string" ? (m as any)[1] : "secret" });
    if (id) n++;
  }
  return out;
}

// Revealed block ids from a note's `revealed` field, which is either a
// list of ids or a list of {id, …} objects depending on the writer.
export function revealedIds(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((r) => (typeof r === "string" ? r : String((r as any)?.id ?? ""))).filter(Boolean);
}

