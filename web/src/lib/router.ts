// Client-side routes: every page is its own URL, so the browser back
// and forward buttons work and pages are deep-linkable. History-API
// routing — the server serves the shell for these paths (see
// internal/server spa fallback); anything unknown falls back to home.
import type { Group, WikiView } from "./appstate.svelte";

export interface Route {
  group: Group;
  view: WikiView | null;
  noteUid: string | null;
}

const WIKI_VIEWS: WikiView[] = ["home", "explorer", "viewer", "editor", "player", "chat"];

/** Canonical URL for a navigation state. Always absolute-path + query. */
export function buildRoute(group: Group, view: WikiView, noteUid: string | null): string {
  let path: string;
  if (group === "wiki") {
    path = view === "home" ? "/" : `/wiki/${view}`;
  } else {
    path = `/${group}`;
  }
  if (noteUid && group === "wiki" && view !== "home") {
    return `${path}?note=${encodeURIComponent(noteUid)}`;
  }
  return path;
}

/** Parse a location into navigation state. Null when the path is not an app route. */
export function parseRoute(pathname: string, search: string): Route | null {
  const params = new URLSearchParams(search);
  const rawNote = params.get("note");
  const noteUid = rawNote && rawNote.length > 0 ? rawNote : null;
  if (pathname === "/" || pathname === "") {
    return { group: "wiki", view: "home", noteUid: null };
  }
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 0) return { group: "wiki", view: "home", noteUid: null };
  if (parts[0] === "vtt" || parts[0] === "creator") {
    if (parts.length > 1) return null;
    return { group: parts[0], view: null, noteUid: null };
  }
  if (parts[0] !== "wiki" || parts.length > 2) return null;
  if (parts.length === 1) return { group: "wiki", view: "home", noteUid: null };
  const view = parts[1] as WikiView;
  if (!WIKI_VIEWS.includes(view)) return null;
  return { group: "wiki", view, noteUid };
}
