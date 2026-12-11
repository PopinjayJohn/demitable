<script lang="ts">
  // VTT center: the board. Initiative, tokens and the dice log live in
  // the right rail; session inputs live in the left sidebar. Tokens are
  // intents; the server is authoritative.
  import { onMount } from "svelte";
  import { loadTabletop, advanceTurn, listEncounters, createEncounter, type TabletopEncounter } from "../lib/tabletop";
  import { authHeaders } from "../lib/auth";
  import { cuesForMood, selectCue, cueBasename, createPlayback, type Cue } from "../lib/cues";
  import { apiFetch } from "../lib/auth";
  import { surfaceVisibility } from "../lib/dashboard";
  import { appState } from "../lib/appstate.svelte";

  // The battle renderer loads lazily so readers never pay for Pixi
  // (decision 7 of the VTT scope). jsdom cannot boot it, so it stays
  // out of unit tests; the Playwright harness covers it instead.
  let BattleMap: any = $state(null);

  let encounter = $state<TabletopEncounter | null>(null);
  let status = $state<string>("idle");
  let encounters = $state<any[]>([]);
  let encStatus = $state<string>("");
  let newEncName = $state<string>("");
  let cues = $state<Cue[]>([]);
  let currentMood = $state<string>("calm");
  let nowPlaying = $state<string>("");
  const playback = createPlayback();

  const sid = $derived(appState.sessionId);
  const eid = $derived(appState.encounterId);
  const displayMode = $derived(appState.displayMode);
  const moodCues = $derived(cuesForMood(cues, currentMood));
  const displayTrack = $derived(selectCue(cues, currentMood) ? cueBasename(selectCue(cues, currentMood)!.src) : "");

  async function load() {
    // Prep mode (ADR-0070): the board works without a session; only an
    // encounter is required. Sessionless routes are GM-only server-side.
    if (!eid) { status = "pick or create an encounter"; return; }
    status = "loading";
    try {
      const data = await loadTabletop(sid, eid);
      encounter = data.encounter;
      for (const n of data.notes ?? []) surfaceVisibility(n);
      status = "loaded";
      void loadMoodAndCues();
    } catch (e: any) {
      status = e?.message ?? "load failed";
      // A stale encounter id (deleted elsewhere) drops back to the picker
      // instead of 404-looping the board.
      if (/404/.test(String(e?.message ?? ""))) {
        encounter = null;
        appState.encounterId = "";
      }
    }
    appState.saveStatus = `board: ${status}`;
  }


  async function loadMoodAndCues() {
    if (!sid) return;
    try {
      const mres = await apiFetch(`/api/v1/sessions/${encodeURIComponent(sid)}/mood`, { headers: authHeaders(), credentials: "same-origin" });
      if (mres.ok) {
        const mj = await mres.json();
        currentMood = String(mj.mood ?? mj.tag ?? mj.value ?? "calm");
      }
    } catch {}
    try {
      const cres = await apiFetch(`/api/v1/sessions/${encodeURIComponent(sid)}/cues`, { headers: authHeaders(), credentials: "same-origin" });
      if (cres.ok) {
        const cj = await cres.json();
        const list = Array.isArray(cj) ? cj : (cj.cues ?? cj.items ?? []);
        cues = (list ?? []).map((c: any) => ({ mood: String(c.mood ?? ""), src: String(c.src ?? c.url ?? c.path ?? ""), title: c.title, id: c.id }));
      }
    } catch {}
  }

  async function loadEncounters() {
    encounters = [];
    encStatus = "listing";
    try {
      encounters = await listEncounters(sid);
      encStatus = encounters.length === 0 ? "none yet" : `live: ${encounters.length}`;
    } catch (e: any) {
      encStatus = e?.message ?? "list failed";
    }
  }

  async function newEncounter() {
    if (displayMode) return;
    encStatus = "creating";
    try {
      const enc = await createEncounter(sid, { name: newEncName.trim() || "Encounter" });
      const id = String(enc.uid ?? enc.id ?? "");
      newEncName = "";
      if (id) appState.encounterId = id;
      await loadEncounters();
      encStatus = id ? `live: ${id.slice(0, 8)}` : "created";
    } catch (e: any) {
      encStatus = e?.message ?? "create failed";
    }
  }

  function pickEncounter(id: string) {
    appState.encounterId = id;
  }

  async function doAdvance() {
    try {
      await advanceTurn(sid, eid);
      await load();
    } catch (e: any) {
      status = e?.message ?? "advance failed";
    }
  }

  $effect(() => {
    appState.rail = railContent;
    return () => { if (appState.rail === railContent) appState.rail = null; };
  });
  // Reload when the sidebar session changes; refresh the encounter list too.
  $effect(() => { void sid; void eid; void load(); });
  $effect(() => { void sid; void loadEncounters(); });

  onMount(() => {
    import("../components/BattleMap.svelte").then((m) => { BattleMap = m.default; }).catch(() => {});
    const params = new URLSearchParams(location.search);
    if (params.get("session") || params.get("sid")) appState.sessionId = params.get("session") || params.get("sid") || "";
    if (params.get("encounter") || params.get("eid")) appState.encounterId = params.get("encounter") || params.get("eid") || "";
    if (params.get("display") === "1") appState.displayMode = true;
    void load();
    // Poll at human cadence (<=1 Hz) per F2a: board p95 ~100 ms, so a 1 s
    // refresh is ~10x the measured worst case and never rAF-polls. Refresh
    // also happens on WT event (vault.changed) in production wiring.
    const timer = setInterval(() => { void load(); }, 1000);
    return () => clearInterval(timer);
  });
</script>

{#snippet railContent()}
  <div class="rail-block">
    <h3 class="rail-title">Initiative</h3>
    <ol class="init">
      {#each (encounter?.initiative_order ?? encounter?.initiative ?? []) as uid, i}
        <li class:current={i === (encounter?.current_turn ?? encounter?.turn ?? 0)}>{uid}</li>
      {/each}
    </ol>
    {#if !displayMode}<button class="btn btn--sm" type="button" onclick={doAdvance}>Advance turn</button>{/if}
  </div>
  <div class="rail-block">
    <h3 class="rail-title">Shared dice log</h3>
    {#if appState.diceLog.length === 0}
      <p class="rail-empty">No rolls yet. Roll from the header.</p>
    {:else}
      <ol class="dicelog">
        {#each appState.diceLog.slice().reverse() as r, i (i)}
          <li class="mono">{JSON.stringify(r).slice(0, 120)}</li>
        {/each}
      </ol>
    {/if}
  </div>
{#if true}
  <div class="rail-block">
    <h3 class="rail-title">Music</h3>
    <p class="mono">mood: {currentMood}</p>
    {#if displayMode}
      {#if displayTrack}<p class="mono">track: {displayTrack}</p>{/if}
    {:else}
      {#if nowPlaying}<p class="mono">playing: {cueBasename(nowPlaying)}</p>{/if}
      {#each moodCues as cue}
        <button class="btn btn--sm" type="button" onclick={() => { playback.play(cue); nowPlaying = cue.src; }}>Play {cue.title ?? cueBasename(cue.src)}</button>
      {/each}
      {#if moodCues.length === 0}<p class="rail-empty">No cues for this mood.</p>{/if}
    {/if}
  </div>
{/if}
{/snippet}

<section class="tabletop" aria-label="Tabletop">
  <div class="board-wrap">
    <div class="board-bar" role="status">
      <span>Status: {status}</span>
      {#if displayMode}<span class="display-badge">Display mode (party-only)</span>{/if}
      {#if encounter?.round !== undefined}<span class="mono">round {String(encounter.round)}</span>{/if}
    </div>
    <div class="board-wrap">
      {#if eid}
        {#if BattleMap}
          <svelte:component this={BattleMap} sid={sid} eid={eid} displayMode={displayMode} />
        {:else}
          <p class="hint">Loading battle map…</p>
        {/if}
      {:else}
        <div class="enc-picker" role="region" aria-label="Choose an encounter">
          <h3>{sid ? "Encounters in this session" : "Prep encounters (no live session)"}</h3>
          {#if !sid}
            <p class="hint">GM prep area: lay out maps and tokens now, start a session when the table is ready.</p>
          {/if}
          {#if encounters.length === 0}
            <p class="hint">None yet — name one and create it, then drag characters onto the board.</p>
          {:else}
            <ul class="enc-list">
              {#each encounters as e (String(e.uid ?? e.id))}
                <li><button class="btn btn--sm" type="button" onclick={() => pickEncounter(String(e.uid ?? e.id))}>{String(e.name ?? e.uid ?? e.id)}</button></li>
              {/each}
            </ul>
            {/if}
            {#if !displayMode}
              <div class="enc-new">
                <input bind:value={newEncName} placeholder="Encounter name" aria-label="New encounter name" />
                <button class="btn btn--sm" type="button" onclick={newEncounter}>New encounter</button>
                {#if encStatus}<span class="mono hint" role="status">{encStatus}</span>{/if}
              </div>
            {/if}
        </div>
      {/if}
      <p class="hint">Drag a character from the sidebar onto the board. Board polls at ≤1 Hz plus WS refresh.</p>
    </div>
</section>

<style>
  .tabletop { background: var(--bg-canvas); height: 100%; overflow-y: auto; padding: var(--space-4); }
  .board-wrap { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; height: 100%; }
  .board-bar { display: flex; gap: var(--space-2); align-items: center; font-size: var(--text-xs); color: var(--fg-muted); flex-wrap: wrap; }
  .display-badge { color: var(--success); font-weight: var(--weight-semibold); }
  .hint { font-size: var(--text-xs); color: var(--fg-subtle); }
  .enc-picker { display: flex; flex-direction: column; gap: var(--space-2); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: var(--space-3); max-width: 28rem; }
  .enc-picker h3 { margin: 0; font-size: var(--text-sm); }
  .enc-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-1); }
  .enc-new { display: flex; gap: var(--space-2); align-items: center; flex-wrap: wrap; }
  .enc-new input { padding: var(--space-1) var(--space-2); border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); color: var(--fg-default); font-size: var(--text-sm); }
  .rail-block + .rail-block { margin-block-start: var(--space-6); }
  .rail-title { font-size: var(--text-2xs); font-weight: var(--weight-bold); letter-spacing: 0.08em; text-transform: uppercase; color: var(--fg-subtle); margin-block-end: var(--space-2); }
  .rail-empty { font-size: var(--text-xs); color: var(--fg-subtle); }
  .init { list-style: decimal; margin: 0 0 var(--space-3); padding-inline-start: var(--space-4); font-size: var(--text-sm); }
  .current { font-weight: var(--weight-bold); color: var(--accent); }
  .dicelog { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: var(--space-1); font-size: var(--text-xs); }
  .dicelog li { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
