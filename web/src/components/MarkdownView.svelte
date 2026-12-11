<script lang="ts">
  // Projected markdown rendered locally. The server is the authority on
  // *what* may be seen (non-GM callers only receive the projected body);
  // this component decides *how* it looks. Secrets arrive only for
  // principals entitled to them and render with the hatch affordance.

  import { renderMarkdown } from "../lib/markdown";
  import { rollDice } from "../lib/api";
  import { expandModifier, modifierTemplateFor } from "../lib/dice";
  import { vaultStore } from "../lib/vaultstore.svelte";
  import { appState } from "../lib/appstate.svelte";
  import type { Snippet } from "svelte";

  let {
    source,
    noteUid = "",
    canReveal = false,
    onReveal = undefined,
    canUnreveal = false,
    onUnreveal = undefined,
    revealed = [],
    resolveWiki = undefined,
    currentDir = "",
    resolveFile = undefined,
    onOpenNote = undefined,
    header = undefined,
    twoCol = false,
  }: {
    source: string;
    noteUid?: string;
    canReveal?: boolean;
    onReveal?: (blockId: string) => void;
    canUnreveal?: boolean;
    onUnreveal?: (blockId: string) => void;
    revealed?: string[];
    resolveWiki?: (name: string) => string | null;
    /** Vault dir of the rendered note, for note-relative links. */
    currentDir?: string;
    /** Resolve a vault-relative file path (joined, unsuffixed) to a uid. */
    resolveFile?: (relPath: string) => string | null;
    onOpenNote?: (uid: string) => void;
    /** Optional lead content rendered inside the prose flow (stat boxes). */
    header?: Snippet;
    /** Two explicit grid columns with the header pinned top-right.
     * Unlike CSS multicol this paints reliably and keeps DOM order. */
    twoCol?: boolean;
  } = $props();

  const html = $derived(renderMarkdown(source ?? "", { resolveWiki, currentDir, resolveFile, revealed, revealButtons: canReveal, unrevealButtons: canUnreveal }));

  let colsEl: HTMLDivElement | null = $state(null);
  let colA: HTMLDivElement | null = $state(null);
  let colB: HTMLDivElement | null = $state(null);
  let movedEl: HTMLDivElement | null = $state(null);
  let balanceQueued = false;

  // Distribute colA's top-level nodes across the two explicit columns so
  // the columns end up roughly balanced. The header (stat box) stays
  // pinned at the top of the right column; moved nodes keep document
  // order. Plain grid, no multicol fragmentainer.
  function balance() {
    balanceQueued = false;
    if (!twoCol || !colA || !colB || !movedEl) return;
    const kids = (el: HTMLElement) => [...el.children].filter((n) => n.nodeType === 1) as HTMLElement[];
    // Restore: everything back into A, in original order.
    const frag = document.createDocumentFragment();
    for (const n of kids(movedEl)) frag.appendChild(n);
    colA.appendChild(frag);
    // Shift trailing nodes into B until the columns balance
    // (keep at least one node in A).
    const TOL = 4;
    let guard = kids(colA).length + 8;
    while (guard-- > 0) {
      const rest = kids(colA);
      if (rest.length <= 1) break;
      if (colA.scrollHeight <= colB.scrollHeight + TOL) break;
      movedEl.prepend(rest[rest.length - 1]);
    }
  }

  function queueBalance() {
    if (balanceQueued) return;
    balanceQueued = true;
    requestAnimationFrame(balance);
  }

  $effect(() => {
    void html;
    void twoCol;
    if (twoCol) queueBalance();
  });

  $effect(() => {
    if (!colsEl) return;
    const ro = new ResizeObserver(() => { if (twoCol) queueBalance(); });
    ro.observe(colsEl);
    const onFonts = () => { if (twoCol) queueBalance(); };
    try { (document as any).fonts?.ready.then(onFonts); } catch { /* ignore */ }
    return () => ro.disconnect();
  });

  async function rollFromProse(btn: HTMLButtonElement, expr: string, label: string) {
    if (!expr) return;
    btn.disabled = true;
    try {
      const rec = await rollDice({ expression: expr, shared: true });
      const total = (rec as any)?.result?.total ?? (rec as any)?.total;
      btn.textContent = total !== undefined ? `${label} = ${total}` : label;
      btn.title = `Rolled ${expr}${total !== undefined ? ` for ${total}` : ""} — shared to the table log`;
      btn.classList.add("dice-rolled");
      appState.diceLog = [...appState.diceLog, (rec as any)?.roll ?? rec].slice(-20);
      appState.rollStatus = total !== undefined ? `${label} = ${total}` : "rolled";
    } catch (e: any) {
      btn.title = e?.message ?? "roll failed";
    } finally {
      btn.disabled = false;
    }
  }

  // A bare modifier has no expression until the pack says what it
  // means: D&D reads "+5" as "d20+5", another system reads it
  // differently, and a pack without a mapping leaves it inert.
  async function rollModifier(btn: HTMLButtonElement, mod: string) {
    const system = String((vaultStore.notes.find((n) => String(n.uid) === noteUid) as any)?.system ?? "");
    if (!system) {
      btn.title = "No system on this note: the modifier has no roll mapping";
      return;
    }
    const template = await modifierTemplateFor(system);
    if (!template) {
      btn.title = `The ${system} pack defines no modifier roll`;
      return;
    }
    await rollFromProse(btn, expandModifier(template, mod), mod);
  }

  function handleClick(ev: MouseEvent) {
    const t = ev.target as HTMLElement;
    const modBtn = t.closest?.("button.dice-roll[data-mod]") as HTMLButtonElement | null;
    if (modBtn && !modBtn.disabled) {
      void rollModifier(modBtn, modBtn.getAttribute("data-mod") ?? "");
      return;
    }
    const diceBtn = t.closest?.("button.dice-roll[data-roll]") as HTMLButtonElement | null;
    if (diceBtn && !diceBtn.disabled) {
      void rollFromProse(diceBtn, diceBtn.getAttribute("data-roll") ?? "", diceBtn.getAttribute("data-roll") ?? "");
      return;
    }
    const revealBtn = t.closest?.("[data-reveal-block]") as HTMLElement | null;
    if (revealBtn && onReveal) {
      onReveal(revealBtn.getAttribute("data-reveal-block") ?? "");
      return;
    }
    const unrevealBtn = t.closest?.("[data-unreveal-block]") as HTMLElement | null;
    if (unrevealBtn && onUnreveal) {
      onUnreveal(unrevealBtn.getAttribute("data-unreveal-block") ?? "");
      return;
    }
    const link = t.closest?.("a.wikilink[data-uid]") as HTMLAnchorElement | null;
    if (link && onOpenNote) {
      ev.preventDefault();
      onOpenNote(link.getAttribute("data-uid") ?? "");
    }
  }
</script>

<div class="markdown" onclick={handleClick}>
  {#if twoCol}
    <div class="cols" bind:this={colsEl}>
      <div class="col prose" bind:this={colA}>{@html html}</div>
      <div class="col prose" bind:this={colB}>
        {#if header}{@render header()}{/if}
        <div class="moved" bind:this={movedEl}></div>
      </div>
    </div>
  {:else}
    <div class="prose">
      {#if header}{@render header()}{/if}
      {@html html}
    </div>
  {/if}
</div>

<style>
  .markdown { position: relative; container-type: inline-size; }
  /* Wide single column: dock a stat box out of the text flow so it
     never impedes prose when there is room — the text keeps its full
     measure and the box sits in what would otherwise be dead space.
     (Only matches the single-column layout, where .prose is direct.) */
  @container (min-width: 60rem) {
    .markdown:has(> .prose > .statbox) > .prose { padding-inline-end: 19rem; }
    .markdown:has(> .prose > .statbox) .statbox {
      position: absolute; inset-block-start: 0; inset-inline-end: 0;
      width: 16rem; margin: 0; float: none;
    }
  }
  .markdown :global(.callout) { margin-block: var(--space-4); padding: var(--space-3); border: 1px solid var(--border-default); border-inline-start-width: 4px; border-radius: var(--radius-md); background: var(--bg-surface-2); }
  .markdown :global(.callout__label) { display: block; font-size: var(--text-2xs); font-weight: var(--weight-bold); letter-spacing: 0.06em; text-transform: uppercase; color: var(--fg-subtle); margin-block-end: var(--space-1); }
  .markdown :global(.statblock) {
    margin-block: var(--space-4); padding: var(--space-4) var(--space-5);
    background: color-mix(in srgb, #f3ead2 68%, var(--bg-surface));
    border-block-start: 5px solid var(--danger);
    border-block-end: 5px solid var(--danger);
    border-radius: var(--radius-sm); box-shadow: var(--shadow-2);
    overflow-wrap: break-word; min-width: 0;
  }
  .markdown :global(.statblock__head) {
    font-family: Georgia, "Times New Roman", serif;
    font-size: 1.6rem; font-weight: var(--weight-bold); letter-spacing: 0.01em;
    color: var(--danger); margin: 0 0 var(--space-1);
    border-block-end: 2px solid var(--danger); padding-block-end: var(--space-1);
  }
  .markdown :global(.statblock__body > p:first-child) { margin-block-start: var(--space-2); }
  .markdown :global(.statblock__body > :last-child) { margin-block-end: 0; }
  .markdown :global(.statblock__body p) { margin-block: var(--space-2); }
  .markdown :global(.statblock__body > ul:first-of-type) { border-block-end: 2px solid var(--danger); padding-block-end: var(--space-2); margin-block: var(--space-2); padding-inline-start: var(--space-5); }
  .markdown :global(.statblock__body ul) { margin-block: var(--space-2); padding-inline-start: var(--space-5); }
  .markdown :global(.statblock li > strong:first-child) { color: var(--danger); }
  .markdown :global(.statblock table) { margin-block: var(--space-2); border-collapse: collapse; font-size: var(--text-sm); }
  .markdown :global(.statblock th) {
    font-family: Georgia, "Times New Roman", serif; color: var(--danger);
    border: none; text-align: center; padding: var(--space-1) var(--space-2);
  }
  .markdown :global(.statblock td) { border: none; text-align: center; padding: var(--space-1) var(--space-2); }
  .markdown :global(.statblock h2) {
    font-family: Georgia, "Times New Roman", serif; font-size: 1.15rem;
    color: var(--danger); border-block-end: 2px solid var(--danger);
    padding-block-end: var(--space-1); margin-block: var(--space-3) var(--space-2);
  }
  .markdown :global(.statblock h3) {
    font-family: Georgia, "Times New Roman", serif; color: var(--danger);
    margin-block: var(--space-3) var(--space-1);
  }
  .markdown :global(.statblock .dice-roll) { font-size: 0.8em; }
  .markdown :global(.admonition) { margin-block: var(--space-4); border: 1px solid var(--border-default); border-inline-start-width: 4px; border-radius: var(--radius-md); background: var(--bg-surface-2); padding: var(--space-3); }
  .markdown :global(.admonition__head) { font-weight: var(--weight-bold); font-size: var(--text-sm); margin-block-end: var(--space-2); }
  .markdown :global(.admonition pre) { margin: 0; white-space: pre-wrap; font-size: var(--text-xs); }
  .markdown :global(.md-table) { margin-block: var(--space-4); }
  .markdown :global(.callout), .markdown :global(.statblock),
  .markdown :global(.admonition), .markdown :global(.secret-block) {
    break-inside: avoid;
  }
  .markdown :global(.secret-block) {
    border: var(--border-width-strong) dashed var(--secret-border);
    outline: 2px solid var(--secret-border);
    outline-offset: 2px;
    border-radius: var(--radius-md); background: var(--secret-subtle);
    background-image: repeating-linear-gradient(45deg, transparent 0 8px, rgb(0 0 0 / 0.03) 8px 9px);
    padding: var(--space-3); margin-block: var(--space-4);
  }
  .markdown :global(.secret-block.secret--revealed) {
    border-color: var(--success-border, var(--success));
    outline-color: var(--success-border, var(--success));
    background-color: var(--success-subtle);
  }
  .markdown :global(.secret-block) { position: relative; }
  .markdown :global(.secret-reveal) {
    position: absolute; inset-block-start: var(--space-2); inset-inline-end: var(--space-2);
    padding: var(--space-1) var(--space-2);
    border: 1px solid var(--secret-border); border-radius: var(--radius-sm);
    background: var(--bg-surface); color: var(--fg-default);
    font-size: var(--text-xs); cursor: pointer; opacity: 0;
  }
  .markdown :global(.secret-block:hover .secret-reveal),
  .markdown :global(.secret-block:focus-within .secret-reveal) { opacity: 1; }
  .markdown :global(table) { border-collapse: collapse; width: 100%; }
  .markdown :global(th), .markdown :global(td) { border: 1px solid var(--border-default); padding: var(--space-1) var(--space-2); font-size: var(--text-sm); }
  .markdown :global(.block-ref) { font-family: var(--font-mono); font-size: 0.75em; color: var(--fg-subtle); user-select: none; }
  /* Explicit two-column grid with JS-balanced content. Plain grid, not
     CSS multicol: no fragmentainer, so painting is reliable and the
     right column can start with its own pinned header. */
  .markdown :global(.cols) { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-6); align-items: start; }
  .markdown :global(.col) { min-width: 0; }
  .markdown :global(.col .statbox) { float: none; width: auto; margin: 0 0 var(--space-4); }
  .markdown :global(.wikilink) { color: var(--accent); text-decoration: underline dotted; }
  .markdown :global(.wikilink.dangling) { color: var(--fg-subtle); text-decoration: underline dotted; cursor: default; }
  .markdown :global(.dice-roll) {
    font-family: var(--font-mono); font-size: 0.85em; padding: 0 var(--space-1);
    border: 1px solid var(--accent-border); border-radius: var(--radius-sm);
    background: var(--accent-subtle); color: var(--fg-default); cursor: pointer;
  }
  .markdown :global(.dice-roll:hover) { background: var(--accent); color: var(--fg-on-accent, #fff); }
  .markdown :global(.dice-roll:disabled) { opacity: 0.6; cursor: wait; }
  .markdown :global(.dice-roll.dice-rolled) { border-style: solid; }
</style>
