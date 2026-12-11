<script lang="ts">
  // The viewer: pages open here, in reading layout. The vault explorer
  // lists; this reads. A two-column toggle maximises above-the-fold
  // prose; the floating button jumps to the editor. Reached by opening
  // any note — there is deliberately no sidebar link.
  import { fetchNote } from "../lib/api";
  import { fetchCharacter } from "../lib/api";
  import { vaultStore } from "../lib/vaultstore.svelte";
  import MarkdownView from "../components/MarkdownView.svelte";
  import NoteCrumbs from "../components/NoteCrumbs.svelte";
  import CharacterCard from "../components/CharacterCard.svelte";
  import NoteContext from "../components/NoteContext.svelte";
  import Icon from "../components/Icon.svelte";
  import { appState, findSecrets, revealedIds } from "../lib/appstate.svelte";
  import { getToken, isGM } from "../lib/auth";
  import { onMount } from "svelte";
  import { WSClient } from "../lib/ws";
  import { dirOf, makeLinkResolver } from "../lib/links";

  let source = $state("");
  let previewError = $state("");
  let twoCol = $state(false);
  let revealed: string[] = $state([]);
  let charDetail = $state<any>(null);
  let ws: WSClient | null = null;

  const eyeAs = $derived(appState.playerEye && appState.eyeTarget ? appState.eyeTarget : "");
  const selected = $derived(vaultStore.notes.find((n) => String(n.uid) === appState.selectedUid) ?? null);
  const secrets = $derived(findSecrets(source));
  const isCharacter = $derived(selected !== null && String((selected as any).type ?? "") === "character");
  // Path-aware link resolution bound to the loaded note list. Wikilinks
  // resolve Obsidian-style (exact path, same-folder, shortest name);
  // relative file links resolve against the open note's directory.
  const linkRes = $derived(makeLinkResolver(
    vaultStore.notes.map((n) => ({ uid: String(n.uid), path: String((n as any).path ?? ""), name: String((n as any).name ?? "") })),
  ));
  const currentDir = $derived(dirOf(String((selected as any)?.path ?? "")));

  async function loadPreview() {
    const uid = appState.selectedUid;
    if (!uid) { source = ""; previewError = ""; revealed = []; charDetail = null; return; }
    try {
      const doc = await fetchNote(uid, eyeAs ? { as: eyeAs } : {});
      source = doc.content;
      revealed = revealedIds((doc as any).revealed);
      previewError = "";
      // Character stat box: GM-context only (the eye must never leak
      // fields the projection withholds — players see sheets, not notes).
      charDetail = null;
      if (!eyeAs && String((doc as any).type ?? "") === "character") {
        try { charDetail = await fetchCharacter(uid); } catch { charDetail = null; }
      }
    } catch (e: any) {
      source = "";
      revealed = [];
      charDetail = null;
      previewError = e?.status === 404 && eyeAs
        ? `No account '${eyeAs}' holds this note — or the account does not exist yet.`
        : (e?.message ?? "preview failed");
    }
  }

  function reveal(blockId: string, audience: any = { all: true }) {
    const uid = appState.selectedUid;
    if (!uid) return;
    const t = getToken();
    if (!t) return;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(t)}`);
    ws.onopen = () => {
      ws.send(JSON.stringify({ v: 1, type: "secret.reveal", data: { note_uid: uid, block_id: blockId, audience } }));
      setTimeout(() => ws.close(), 500);
    };
    ws.onmessage = () => loadPreview();
  }

  function unreveal(blockId: string, audience: any = { all: true }) {
    const uid = appState.selectedUid;
    if (!uid) return;
    const t = getToken();
    if (!t) return;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const w = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(t)}`);
    w.onopen = () => {
      w.send(JSON.stringify({ v: 1, type: "secret.unreveal", data: { note_uid: uid, block_id: blockId, audience } }));
      setTimeout(() => w.close(), 500);
    };
    w.onmessage = () => loadPreview();
  }

  onMount(() => {
    const t = getToken();
    if (!t) return;
    ws = new WSClient({
      onSecretRevealed: () => { void loadPreview(); },
      onSecretUnrevealed: () => { void loadPreview(); },
      onNoteSaved: (d) => { if (!d?.uid || d.uid === appState.selectedUid) void loadPreview(); },
      onVaultChanged: () => { void loadPreview(); },
    });
    ws.connect();
    return () => { ws?.close(); ws = null; };
  });

  $effect(() => { void appState.selectedUid; void eyeAs; void loadPreview(); });
  $effect(() => {
    appState.rail = railContent;
    return () => { if (appState.rail === railContent) appState.rail = null; };
  });
</script>

{#snippet cardHeader()}
  {#if isCharacter && charDetail}
    <CharacterCard
      name={String(charDetail.name ?? selected?.name ?? selected?.uid ?? "")}
      computed={(charDetail.computed ?? {}) as Record<string, unknown>}
      data={(charDetail.data ?? charDetail.fields ?? {}) as Record<string, unknown>}
      system={String((selected as any)?.system ?? (charDetail as any)?.system ?? "")}
      onOpenSheet={() => { if (selected) { appState.selectedCharacterUid = String(selected.uid); appState.go("creator"); } }}
    />
  {/if}
{/snippet}

{#snippet railContent()}
  <NoteContext note={selected} {secrets} {revealed} onReveal={reveal} onUnreveal={unreveal} />
{/snippet}

<section class="viewer" aria-label="Note viewer">
  {#if selected}
    <header class="note-head">
      <NoteCrumbs path={String((selected as any).path ?? "")} current={String(selected.name ?? selected.uid)} />
      <div class="note-head__actions">
        <button class="btn btn--sm" class:is-active={twoCol} aria-pressed={twoCol} onclick={() => (twoCol = !twoCol)} title="Two-column layout uses the full area">
          <Icon name="list" size={13} /> {twoCol ? "One column" : "Two columns"}
        </button>
      </div>
    </header>
    {#if appState.playerEye}
      <div class="eye-banner" role="status"><Icon name="eye" size={14} /><span>Rendered as <strong>{eyeAs || "…"}</strong> — what the server sends them.</span></div>
    {/if}
    <div class="note-body">
      {#if previewError}
        <div class="absent" role="status"><Icon name="eye-off" size={22} /><h3>Not in this view</h3><p>{previewError}</p></div>
      {:else}
        <MarkdownView
          {source}
          noteUid={String(selected.uid)}
          canReveal={!eyeAs}
          canUnreveal={!eyeAs && isGM()}
          onReveal={reveal}
          onUnreveal={unreveal}
          {revealed}
          header={cardHeader}
          {twoCol}
          resolveWiki={(name) => linkRes.resolveWiki(name, currentDir)}
          resolveFile={linkRes.resolveFile}
          {currentDir}
          onOpenNote={(uid) => (appState.selectedUid = uid)}
        />
      {/if}
    </div>
    <button class="fab" onclick={() => appState.go("wiki", "editor")} title="Edit in editor" aria-label="Edit in editor">
      <Icon name="pencil" size={18} />
    </button>
  {:else}
    <div class="absent">
      <Icon name="eye" size={22} />
      <h3>No page open</h3>
      <p>Pick a page in the vault explorer.</p>
      <button class="btn btn--sm" onclick={() => appState.go("wiki", "explorer")}>Open the vault explorer</button>
    </div>
  {/if}
</section>

<style>
  .viewer { position: relative; display: flex; flex-direction: column; height: 100%; overflow: hidden; background: var(--bg-surface); }
  .note-head { display: flex; align-items: center; gap: var(--space-4); padding: var(--space-2) var(--space-4); border-block-end: 1px solid var(--border-subtle); min-height: 3rem; }
  .note-head__actions { display: flex; gap: var(--space-2); flex: none; }
  .eye-banner { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-4); background: var(--accent-subtle); border-block-end: 1px solid var(--accent-border); font-size: var(--text-xs); }
  .note-body { flex: 1; overflow-y: auto; padding: var(--space-4); }
  .absent { display: flex; flex-direction: column; align-items: center; gap: var(--space-2); padding: var(--space-10) var(--space-4); text-align: center; color: var(--fg-muted); margin: auto; }
  .absent h3 { font-size: var(--text-base); color: var(--fg-default); }
  .absent p { font-size: var(--text-sm); max-width: 30rem; }
  .fab {
    position: absolute; inset-inline-end: var(--space-4); inset-block-end: var(--space-4);
    width: 3rem; height: 3rem; display: grid; place-items: center;
    border-radius: var(--radius-pill); border: 1px solid var(--accent-border);
    background: var(--accent); color: var(--fg-on-accent, #fff); cursor: pointer;
    box-shadow: var(--shadow-3);
  }
  .fab:hover { background: var(--accent-hover); }
</style>
