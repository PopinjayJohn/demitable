// Client-side routes: every page is its own URL, so the browser back
// and forward buttons work and pages are deep-linkable. History-API
// routing — the server serves the shell for these paths (see
// internal/server spa fallback); anything unknown falls back to home.
import type { Group, WikiView } from "./appstate.svelte";
import { stripNoteSuffix } from "./links";

export interface Route {
  group: Group;
  view: WikiView | null;
  /** Legacy uid addressing (?note=<uid>). Redirects to the path form. */
  noteUid: string | null;
  /** Folder-based addressing (/wiki/<vault path>). The default view. */
  notePath: string | null;
  /** Editor flag (?edit on a note path). */
  edit: boolean;
}

const WIKI_VIEWS: WikiView[] = ["home", "explorer", "viewer", "editor", "player", "chat"];

/** Encode a vault-relative path for a URL: per segment, so slashes survive. */
export function encodeNotePath(path: string): string {
  return String(path ?? "")
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
}

/** Canonical URL for a navigation state. The viewer is the default
 * action on a page, so notes address by folder path with no verb:
 * /wiki/Notes/World/Locations/X. ?edit opens the editor instead. */
export function buildRoute(group: Group, view: WikiView, noteUid: string | null, notePath?: string | null): string {
  if (group === "wiki") {
    if (view === "home") return "/";
    if ((view === "viewer" || view === "editor") && (notePath || noteUid)) {
      // Canonical form never carries the file suffix.
      if (notePath) return `/wiki/${encodeNotePath(stripNoteSuffix(notePath))}${view === "editor" ? "?edit" : ""}`;
      return `/wiki/${view}?note=${encodeURIComponent(noteUid ?? "")}`;
    }
    if (view === "viewer") return "/wiki/viewer";
    if (view === "editor") return "/wiki/editor";
    return `/wiki/${view}`;
  }
  return `/${group}`;
}

/** Parse a location into navigation state. Null when the path is not an app route. */
export function parseRoute(pathname: string, search: string): Route | null {
  const params = new URLSearchParams(search);
  const rawNote = params.get("note");
  const noteUid = rawNote && rawNote.length > 0 ? rawNote : null;
  const edit = params.has("edit");
  const blank: Route = { group: "wiki", view: "home", noteUid: null, notePath: null, edit: false };
  if (pathname === "/" || pathname === "") {
    return { ...blank, noteUid };
  }
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 0) return { ...blank, noteUid };
  if (parts[0] === "vtt" || parts[0] === "creator") {
    if (parts.length > 1) return null;
    return { group: parts[0], view: null, noteUid: null, notePath: null, edit: false };
  }
  if (parts[0] !== "wiki") return null;
  if (parts.length === 1) {
    // /wiki alone is home; a legacy ?note= redirects once resolved.
    return { ...blank, noteUid };
  }
  const rest = parts.slice(1).map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });
  // Reserved view words stay views (legacy bookmarks keep working); a
  // top-level note colliding with one is unreachable by URL.
  if (rest.length === 1 && (WIKI_VIEWS as string[]).includes(rest[0])) {
    if (rest[0] === "home") return { ...blank, noteUid };
    return { group: "wiki", view: rest[0] as WikiView, noteUid, notePath: null, edit };
  }
  // Anything else is a folder path; viewing is the default action.
  const notePath = rest.join("/");
  if (!notePath) return null;
  return { group: "wiki", view: edit ? "editor" : "viewer", noteUid, notePath, edit };
}
