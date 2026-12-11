// Client-side markdown rendering for projected note content.
//
// The server's `/render` endpoint is an escaped-text stub (sanitisation
// policy pending) and serves `n.Raw` to the GM — frontmatter included. So
// the webapp renders locally: strip frontmatter, render GFM, then
// sanitise. The trust boundary is unchanged: non-GM callers only ever
// receive the server-projected body, and secrets are styled here, never
// reconstructed — stripped text cannot come back through this module.

import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import { visit } from "unist-util-visit";
import { resolveAgainstDir } from "./links";
import type { Root as HastRoot, Element as HastElement, Text as HastText } from "hast";
import type { Root as MdastRoot, Text as MdastText, Parent as MdastParent } from "mdast";

// The sanitiser's default schema allows no classes and no data
// attributes; the visibility and secret affordances need both. Note that
// `className` values are checked individually, so each class this module
// emits is allowlisted here — anything else is dropped, which is the
// fail-closed behaviour we want.
const CLASS_ALLOW = [
  "wikilink",
  "dangling",
  "secret-block",
  "secret-block__head",
  "callout",
  "block-ref",
  "statblock",
  "statblock__head",
  "statblock__body",
  "admonition",
  "admonition__head",
  "admonition__body",
  "callout__label",
  "secret--revealed",
  "secret-reveal",
  "secret-unreveal",
  "dice-roll",
];
const CLASS_RE = [/^callout-/, /^admonition-/, /^language-/];

// A per-tag `className` allow-list (e.g. footnotes on `a`) shadows the
// `*` entry — findDefinition returns the first match — so the classes
// this module emits are merged into each tag's own tuple rather than
// added globally. Anything not listed is dropped, fail-closed.
function allowClasses(existing: readonly unknown[] | undefined): unknown[] {
  const vals: unknown[] = [];
  const rest: unknown[] = [];
  for (const e of existing ?? []) {
    if (Array.isArray(e) && e[0] === "className") vals.push(...e.slice(1));
    else rest.push(e);
  }
  return [...rest, ["className", ...vals, ...CLASS_ALLOW, ...CLASS_RE]];
}
const attrs = defaultSchema.attributes as Record<string, readonly unknown[] | undefined>;
const schema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), "button"],
  attributes: {
    ...defaultSchema.attributes,
    "*": [...(attrs["*"] ?? []), "dataBlockId", "dataUid", "dataRevealBlock", "dataUnrevealBlock", "dataRoll", "dataMod"],
    a: allowClasses(attrs["a"]),
    blockquote: allowClasses(attrs["blockquote"]),
    button: allowClasses(attrs["button"]),
    div: allowClasses(attrs["div"]),
    p: allowClasses(attrs["p"]),
    pre: allowClasses(attrs["pre"]),
    span: allowClasses(attrs["span"]),
  },
};

export function stripFrontmatter(src: string): string {
  const text = src.replace(/\r\n/g, "\n");
  if (!text.startsWith("---\n") && text !== "---") return src;
  const lines = text.split("\n");
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---" || lines[i].trim() === "...") {
      return lines.slice(i + 1).join("\n");
    }
  }
  return src;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// --- remark: relative file links ------------------------------------------
// Markdown links the SRD writes as files ([Aboleth](./aberration/x.md))
// resolve against the linking note's directory into uids, using the same
// audience-safe index as wikilinks (notes the caller may already see).
// Unresolvable targets keep their href: the path-based URL will show a
// proper not-found state instead of a silent dead end.

function remarkRelativeLinks(resolveFile?: (relPath: string) => string | null, currentDir?: string) {
  return (tree: MdastRoot) => {
    if (!resolveFile) return;
    const dir = currentDir ?? "";
    visit(tree, "link", (node: any) => {
      const url = String(node.url ?? "");
      if (!url || /^(https?:|mailto:|tel:|data:|blob:|#|\/)/i.test(url)) return;
      // Only explicitly relative links (./x, ../x) join onto the current
      // directory. Bare paths (compendium/feats/x) are vault-rooted —
      // joining those to the current dir produces garbage that matches
      // nothing (e.g. every link on compendium/backgrounds/*).
      const joined = /^\.\.?(\/|$)/.test(url) ? resolveAgainstDir(url, dir) : url;
      const uid = resolveFile(joined);
      const props = (node.data ??= {}).hProperties ??= {};
      if (uid) {
        node.url = `#note:${uid}`;
        props.className = [...(props.className ?? []), "wikilink"];
        props.dataUid = uid;
      } else {
        props.className = [...(props.className ?? []), "wikilink", "dangling"];
      }
    });
  };
}

// --- remark: wikilinks ------------------------------------------------------
// [[Target]] and [[Target|alias]] become links when the caller can resolve
// the name to a uid, and inert styled spans otherwise. A dangling link is
// present but not followable — never a dead navigation.

const WIKILINK_RE = /\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\]/g;

function remarkWikilinks(resolve?: (name: string) => string | null) {
  return (tree: MdastRoot) => {
    visit(tree, "text", (node: MdastText, index: number | undefined, parent: MdastParent | undefined) => {
      if (index === undefined || !parent || parent.type === "link") return;
      const value = node.value;
      WIKILINK_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      let last = 0;
      const out: Array<MdastText | any> = [];
      let changed = false;
      while ((m = WIKILINK_RE.exec(value)) !== null) {
        changed = true;
        if (m.index > last) out.push({ type: "text", value: value.slice(last, m.index) });
        const target = m[1].trim();
        const alias = (m[2] ?? target).trim();
        const uid = resolve?.(target) ?? null;
        out.push({
          type: "link",
          url: uid ? `#note:${uid}` : "#",
          data: {
            hProperties: uid
              ? { className: ["wikilink"], dataUid: uid }
              : { className: ["wikilink", "dangling"] },
          },
          children: [{ type: "text", value: alias }],
        });
        last = m.index + m[0].length;
      }
      if (!changed) return;
      if (last < value.length) out.push({ type: "text", value: value.slice(last) });
      parent.children.splice(index, 1, ...out as any);
      return index + out.length;
    });
  };
}

// --- rehype: callouts, block refs, statblocks --------------------------------

function hastText(el: HastElement): string {
  let s = "";
  const walk = (n: any) => {
    if (n.type === "text") s += (n as HastText).value;
    if (Array.isArray((n as any).children)) for (const c of (n as any).children) walk(c);
  };
  walk(el);
  return s;
}

function firstTextNode(el: HastElement): HastText | null {
  let found: HastText | null = null;
  const walk = (n: any) => {
    if (found) return;
    if (n.type === "text") { found = n as HastText; return; }
    if (Array.isArray(n.children)) for (const c of n.children) walk(c);
  };
  for (const c of el.children) walk(c);
  return found;
}

function rehypeCallouts(options?: { revealed?: string[]; revealButtons?: boolean; unrevealButtons?: boolean }) {
  const revealed = new Set(options?.revealed ?? []);
  const revealButtons = options?.revealButtons ?? false;
  const unrevealButtons = options?.unrevealButtons ?? false;
  return (tree: HastRoot) => {
    visit(tree, "element", (node: any) => {
      if (node.tagName !== "blockquote") return;
      const el = node as HastElement;
      const first = el.children.find((c) => c.type === "element") as HastElement | undefined;
      if (!first || first.tagName !== "p") return;
      const text = hastText(first);
      const m = text.match(/^\s*\[!([\w-]+)\]\s*([+-]?)\s*/);
      if (!m) return;
      const kind = m[1].toLowerCase();
      const tn = firstTextNode(first);
      if (tn) tn.value = tn.value.replace(/^\s*\[![\w-]+\]\s*[+-]?\s*/, "");
      const props = (el.properties ??= {}) as Record<string, unknown>;
      if (kind === "secret") {
        // GM-only block: an outline plus hatch so it reads as "concealed"
        // rather than "warning" under greyscale — secrets are not errors.
        // No label is injected; the border pattern carries the meaning.
        // Already-revealed blocks get the shared-colour outline instead.
        const all = hastText(el);
        const idm = all.match(/\^([\w-]+)\s*$/);
        const isRevealed = !!idm && revealed.has(idm[1]);
        props.className = ["secret-block", ...(isRevealed ? ["secret--revealed"] : [])];
        if (idm) {
          (props as any).dataBlockId = idm[1];
          const last = [...el.children].reverse().find((c) => c.type === "element") as HastElement | undefined;
          const ltn = last ? firstTextNode(last) : null;
          if (ltn) ltn.value = ltn.value.replace(/\s*\^[\w-]+\s*$/, "");
        }
        // An in-body reveal affordance for the GM: hidden until the
        // block is hovered or focused, so reading prose stays clean.
        // Reveal is monotonic over the wire: a client that has already
        // fetched the block keeps it. Un-reveal only affects future fetches,
        // re-renders and replays; it cannot recall text already sent.
        if (revealButtons && idm && !isRevealed) {
          el.children.push({
            type: "element",
            tagName: "button",
            properties: { className: ["secret-reveal"], dataRevealBlock: idm[1] },
            children: [{ type: "text", value: "Reveal" }],
          } as any);
        }
        if (unrevealButtons && idm && isRevealed) {
          el.children.push({
            type: "element",
            tagName: "button",
            properties: { className: ["secret-unreveal"], dataUnrevealBlock: idm[1] },
            children: [{ type: "text", value: "Un-reveal" }],
          } as any);
        }
      } else {
        props.className = ["callout", `callout-${kind}`];
        el.children.unshift({
          type: "element",
          tagName: "div",
          properties: { className: ["callout__label"] },
          children: [{ type: "text", value: kind }],
        } as any);
      }
    });
  };
}

function rehypeBlockRefs() {
  return (tree: HastRoot) => {
    visit(tree, "element", (node: any) => {
      if (node.tagName !== "p") return;
      const el = node as HastElement;
      if (/^\^[\w-]+$/.test(hastText(el).trim())) {
        (el.properties ??= {} as any).className = ["block-ref"];
      }
    });
  };
}

// --- rehype: rollable dice ---------------------------------------------------
// Backticked code spans whose whole text is a dice expression, backticked
// bare modifiers (`+5` rolls d20+5), and bare dice expressions in prose
// and tables, become roll buttons. The server is the roller: clicking
// POSTs the expression to /api/v1/roll and the result goes to the shared
// log. Client-side matching is deliberately conservative — a span the
// engine would reject stays inert text rather than a button that 400s:
// counts stay under the engine's 1000-die cap, `d20` without a count is
// left alone, and `6d6 × 10`-style multipliers are never half-rolled.

const DICE_SIDES_NUM = String.raw`(?:\d{1,4})`;
const DICE_SIDES_ANY = String.raw`(?:\d{1,4}|[A-Za-z_][\w\-.]*|\{[^}]*\})`;
const DICE_SUFFIX = String.raw`(?:kh\d{1,2}|kl\d{1,2}|(?:>=|<=)\d+)?`;
// A bare die defaults to one: d20 rolls 1d20 (the engine agrees).
// Table-named sides ("dataview", "damage" as a word) need an explicit
// count, so ordinary words never match.
const DICE_CORE = `(?:\\d{1,3}[dD]${DICE_SIDES_ANY}${DICE_SUFFIX}|[dD]${DICE_SIDES_NUM}${DICE_SUFFIX})`;
const DICE_TERM = `(?:\\d+|\\{[^}]*\\}|${DICE_CORE})`;
const DICE_FULL_RE = new RegExp(`^${DICE_CORE}(?:\\s*[+-]\\s*${DICE_TERM})*$`);
const DICE_BARE_NUM = `(?:(?:\\d{1,3})?[dD]\\d{1,4}${DICE_SUFFIX})`;
const DICE_BARE_RE = new RegExp(
  `(?<![\\w{.])${DICE_BARE_NUM}(?:\\s*[+-]\\s*\\d+)*(?![\\w}.])(?!\\s*[×x*]\\s*\\d)`,
  "g",
);
const DICE_SIGNED_RE = /^[+-]\d{1,3}$/;

function diceButton(expr: string, label?: string): any {
  return {
    type: "element",
    tagName: "button",
    properties: { className: ["dice-roll"], dataRoll: expr, title: `Roll ${expr}` },
    children: [{ type: "text", value: label ?? expr }],
  };
}

// Split one text node around every bare dice match. Returns the
// replacement nodes, or null when nothing matched.
function splitDiceText(value: string): any[] | null {
  DICE_BARE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  let last = 0;
  const out: any[] = [];
  let changed = false;
  while ((m = DICE_BARE_RE.exec(value)) !== null) {
    changed = true;
    if (m.index > last) out.push({ type: "text", value: value.slice(last, m.index) });
    out.push(diceButton(m[0]));
    last = m.index + m[0].length;
  }
  if (!changed) return null;
  if (last < value.length) out.push({ type: "text", value: value.slice(last) });
  return out;
}

// A bare signed modifier (`+5`, including the U+2212 minus some sources
// emit). The expression it rolls is per-system ("d20+5" for D&D),
// resolved at click time from the pack — so the button carries the raw
// modifier and no expression.
function diceModButton(mod: string): any {
  return {
    type: "element",
    tagName: "button",
    properties: { className: ["dice-roll", "dice-mod"], dataMod: mod },
    children: [{ type: "text", value: mod }],
  };
}

const SIGNED_BARE_RE = /(?<![\w\d{.-])([+\-\u2212]\d{1,3})(?![\w\d}.])/g;

function splitSignedText(value: string): any[] | null {
  SIGNED_BARE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  let last = 0;
  const out: any[] = [];
  let changed = false;
  while ((m = SIGNED_BARE_RE.exec(value)) !== null) {
    changed = true;
    if (m.index > last) out.push({ type: "text", value: value.slice(last, m.index) });
    out.push(diceModButton(m[1]));
    last = m.index + m[1].length;
  }
  if (!changed) return null;
  if (last < value.length) out.push({ type: "text", value: value.slice(last) });
  return out;
}

function rehypeDice() {
  return (tree: HastRoot) => {
    visit(tree, "element", (node: any, index: number | undefined, parent: any) => {
      if (index === undefined || !parent) return;
      const el = node as HastElement;
      // Inline code spans only (fenced blocks stay literal): a whole
      // dice expression, or a bare signed modifier (resolved per-system
      // at click time from the pack: `+5` is d20+5 for D&D).
      if (el.tagName === "code" && (parent as any).tagName !== "pre") {
        const text = hastText(el).trim();
        if (text && DICE_FULL_RE.test(text)) {
          parent.children.splice(index, 1, diceButton(text));
          return index + 1;
        }
        if (text && DICE_SIGNED_RE.test(text)) {
          parent.children.splice(index, 1, diceModButton(text));
          return index + 1;
        }
        return;
      }
      // Bare dice in rendered prose and tables — never inside fenced
      // code, links, or existing buttons.
      if (el.tagName === "pre" || el.tagName === "code" || el.tagName === "a" || el.tagName === "button") return;
      if (!Array.isArray(el.children)) return;
      const kids = el.children as any[];
      for (let i = 0; i < kids.length; i++) {
        const child = kids[i];
        if (!child || child.type !== "text") continue;
        // Dice first, then bare signed modifiers on whatever text is
        // left: a "+5" next to a "2d6" still resolves per-system.
        const diced = splitDiceText(String(child.value ?? "")) ?? [{ type: "text", value: String(child.value ?? "") }];
        const out: any[] = [];
        for (const piece of diced) {
          if (piece.type !== "text") {
            out.push(piece);
            continue;
          }
          const mods = splitSignedText(String(piece.value ?? ""));
          if (mods) out.push(...mods);
          else out.push(piece);
        }
        if (out.length === 1 && out[0] === child) continue;
        kids.splice(i, 1, ...out);
        i += out.length - 1;
      }
    });
  };
}

function rehypeStatblocks(calloutOpts?: { revealed?: string[]; revealButtons?: boolean; unrevealButtons?: boolean }, resolveWiki?: (name: string) => string | null) {
  return (tree: HastRoot) => {
    visit(tree, "element", (node: any, index: number | undefined, parent: any) => {
      if (node.tagName !== "pre" || !parent || index === undefined) return;
      const el = node as HastElement;
      const code = el.children.find((c) => c.type === "element") as HastElement | undefined;
      if (!code || code.tagName !== "code") return;
      const cls = ((code.properties?.className as string[] | undefined) ?? []).join(" ");
      const stat = cls.match(/language-(ad-)?statblock/);
      const admon = !stat && cls.match(/language-ad-([\w-]+)/);
      if (!stat && !admon) return;
      const text = hastText(code);
      const title = text.match(/^title:\s*(.+)$/m)?.[1]?.trim() ?? (admon ? admon[1] : "Stat block");
      // The body is markdown, not code: render it into real structure
      // (headings, lists, tables, trait names) so it can be styled like
      // a printed statblock. The fantasy-statblocks layout is the model:
      // a name head, an italic type line, ruled AC/HP groups, an ability
      // table, and red section heads — all from the note's own prose.
      const bodySrc = text.replace(/^title:\s*.+$/m, "").replace(/^\n/, "");
      let bodyKids: any[] = [{ type: "text", value: bodySrc }];
      try {
        const innerProc = unified()
          .use(remarkParse)
          .use(remarkGfm)
          .use(remarkWikilinks as any, resolveWiki)
          .use(remarkRehype)
          .use(rehypeCallouts as any, calloutOpts)
          .use(rehypeBlockRefs as any)
          .use(rehypeDelink as any);
        const innerRoot = innerProc.runSync(innerProc.parse(bodySrc)) as unknown as HastRoot;
        if (innerRoot && Array.isArray(innerRoot.children) && innerRoot.children.length) {
          bodyKids = innerRoot.children as any[];
        }
      } catch {
        // Fall through to raw text on any inner failure.
      }
      el.children = [
        {
          type: "element",
          tagName: "div",
          properties: { className: [stat ? "statblock__head" : "admonition__head"] },
          children: [{ type: "text", value: title }],
        } as any,
        {
          type: "element",
          tagName: "div",
          properties: { className: [stat ? "statblock__body" : "admonition__body"] },
          children: bodyKids,
        } as any,
      ];
      // A rendered block is a div, not preformatted text: the inner
      // markdown is real structure, so the pre wrapper (monospace,
      // preserved whitespace, default margins) must go with it.
      const block: any = {
        type: "element",
        tagName: "div",
        properties: { className: [stat ? "statblock" : "admonition", ...(admon ? [`admonition-${admon[1]}`] : [])] },
        children: el.children,
      };
      parent.children.splice(index, 1, block);
      // Ability modifiers in a statblock's ability table roll the
      // matching check: 13 (+1) rolls d20+1.
      return index + 1;
    });
  };
}

// Links the note did not write as wikilinks stay inert text: an inner
// statblock link like `compendium/items/shield-xphb.md` has no resolver
// and must not become navigation to a 404.
function rehypeDelink() {
  return (tree: HastRoot) => {
    visit(tree, "element", (node: any, index: number | undefined, parent: any) => {
      if (node.tagName !== "a" || index === undefined || !parent) return;
      const cls = ((node as HastElement).properties?.className as string[] | undefined) ?? [];
      if (cls.includes("wikilink")) return;
      parent.children.splice(index, 1, ...((node as HastElement).children ?? []));
      return index;
    });
  };
}

export interface RenderOptions {
  resolveWiki?: (name: string) => string | null;
  /** Vault dir of the note being rendered, for note-relative links. */
  currentDir?: string;
  /** Resolve a vault-relative file path (joined, unsuffixed) to a uid. */
  resolveFile?: (relPath: string) => string | null;
  /** Block ids already revealed to the table: green outline, no button. */
  revealed?: string[];
  /** Append a hover reveal button to unrevealed secrets (GM view). */
  revealButtons?: boolean;
  /** Append a hover un-reveal button to revealed secrets (GM view). */
  unrevealButtons?: boolean;
}

export function renderMarkdown(src: string, opts: RenderOptions = {}): string {
  const body = stripFrontmatter(src);
  try {
    const file = unified()
      .use(remarkParse)
      .use(remarkGfm)
      .use(remarkWikilinks as any, opts.resolveWiki)
      .use(remarkRelativeLinks as any, opts.resolveFile, opts.currentDir)
      .use(remarkRehype)
      .use(rehypeCallouts as any, { revealed: opts.revealed, revealButtons: opts.revealButtons, unrevealButtons: opts.unrevealButtons })
      .use(rehypeBlockRefs as any)
      .use(rehypeStatblocks as any, { revealed: opts.revealed, revealButtons: opts.revealButtons, unrevealButtons: opts.unrevealButtons }, opts.resolveWiki)
      .use(rehypeDice as any)
      .use(rehypeSanitize, schema as any)
      .use(rehypeStringify)
      .processSync(body);
    return String(file);
  } catch {
    return `<pre>${escapeHtml(body)}</pre>`;
  }
}
