// Folder-based link resolution (Obsidian-style).
//
// Notes link by path ([[a/b/Page]], [t](../sib/Page.md)), but the app
// addresses notes by uid. These pure helpers bridge the two using the
// already-loaded O2 note list — no per-link reads. Resolution order
// mirrors Obsidian: exact path, then same-folder-relative, then bare
// name with a same-folder preference and shortest-path wins.

export interface LinkableNote {
  uid: string;
  path: string;
  name?: string;
}

/** Normalise a raw link target to a vault-relative path, or null when
 * the target is not a path-like reference (external URL, anchor). */
export function normalizeLinkPath(target: string): string | null {
  let t = String(target ?? "").trim();
  if (!t) return null;
  // Drop any #section fragment: links open the page, not the heading.
  const hash = t.indexOf("#");
  if (hash >= 0) t = t.slice(0, hash);
  t = t.trim();
  if (!t || /^(https?:|mailto:|tel:|data:|blob:|#)/i.test(t)) return null;
  t = t.replace(/\\/g, "/");
  // Strip a single leading ./ or / (vault-rooted); reject escapes.
  while (t.startsWith("./")) t = t.slice(2);
  if (t.startsWith("/")) t = t.slice(1);
  const parts: string[] = [];
  for (const seg of t.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (parts.length === 0) return null;
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  if (parts.length === 0) return null;
  let p = parts.join("/");
  // SRD pages link with their filename: ./x.md resolves to note x.
  p = p.replace(/\.markdown$/i, "").replace(/\.md$/i, "");
  return p || null;
}

/** Resolve a normalised vault-relative path against a base directory
 * (lexical .. handling for already-normalised input). */
export function resolveAgainstDir(path: string, dir: string): string {
  if (!path || path.startsWith("/")) return path;
  if (!dir) return path;
  const out: string[] = dir.split("/").filter(Boolean);
  for (const seg of path.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}

function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

export { dirOf };

function baseOf(path: string): string {
  const b = path.slice(path.lastIndexOf("/") + 1);
  return b.replace(/\.markdown$/i, "").replace(/\.md$/i, "");
}

/** Note paths as stored (with .md) normalised the same way targets
 * are, so "rules/x" matches "rules/x.md". */
function normNotePath(p: string): string {
  return stripNoteSuffix(String(p ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""));
}

/** Strip a note file suffix for display/URL use. Only the trailing
 * suffix goes: "x.md" -> "x", "x.markdown" -> "x". */
export function stripNoteSuffix(p: string): string {
  return String(p ?? "").replace(/\.markdown$/i, "").replace(/\.md$/i, "");
}

/**
 * Resolve a raw wikilink/markdown-link target to a note uid.
 *
 * @param target  the raw target ("Page", "a/b/Page", "./sib.md", "a/b/Page#sec")
 * @param fromDir vault dir of the linking note ("" for root), for
 *   relative targets and the same-folder preference
 * @param notes   the loaded note list
 * @returns the winning uid, or null when nothing matches
 */
export function resolveLinkTarget(target: string, fromDir: string, notes: readonly LinkableNote[]): string | null {
  const norm = normalizeLinkPath(target);
  if (!norm) return null;
  const hasSlash = norm.includes("/");
  const paths = new Map<string, LinkableNote>();
  for (const n of notes) paths.set(normNotePath(n.path), n);

  // 1. Exact vault-relative path (case-sensitive, then insensitive).
  const exact = paths.get(norm);
  if (exact) return exact.uid;
  const lower = norm.toLowerCase();
  for (const [p, n] of paths) {
    if (p.toLowerCase() === lower) return n.uid;
  }

  // 2. Relative to the linking note's directory.
  if (!norm.startsWith("/")) {
    const rel = resolveAgainstDir(norm, fromDir);
    if (rel !== norm) {
      const hit = paths.get(rel);
      if (hit) return hit.uid;
      const relLower = rel.toLowerCase();
      for (const [p, n] of paths) {
        if (p.toLowerCase() === relLower) return n.uid;
      }
    }
  }

  // 3. Suffix match for qualified-but-partial paths ("b/Page").
  if (hasSlash) {
    const cands = [...paths.entries()]
      .filter(([p]) => p === norm || p.endsWith("/" + norm))
      .map(([, n]) => n);
    if (cands.length > 0) return pickWinner(cands, fromDir);
  }

  // 4. Bare name: filename stem or display name, same-folder first,
  // shortest path wins (Obsidian's rule).
  const cands = notes.filter((n) => baseOf(n.path).toLowerCase() === lower || String(n.name ?? "").toLowerCase() === lower);
  if (cands.length === 0) return null;
  return pickWinner(cands, fromDir);
}

function pickWinner(cands: readonly LinkableNote[], fromDir: string): string {
  const sameDir = cands.filter((n) => dirOf(n.path) === fromDir);
  const pool = sameDir.length > 0 ? sameDir : [...cands];
  pool.sort((a, b) => a.path.length - b.path.length || (a.path < b.path ? -1 : 1));
  return pool[0].uid;
}

/**
 * Bundle the two resolvers a Markdown surface needs, bound to one
 * note list. resolveWiki handles [[targets]] with Obsidian ordering;
 * resolveFile handles already-joined relative file paths from the
 * markdown-link pass.
 */
export function makeLinkResolver(notes: readonly LinkableNote[]) {
  return {
    resolveWiki: (target: string, fromDir = ""): string | null => resolveLinkTarget(target, fromDir, notes),
    resolveFile: (joinedPath: string): string | null => resolveLinkTarget(joinedPath, "", notes),
  };
}
