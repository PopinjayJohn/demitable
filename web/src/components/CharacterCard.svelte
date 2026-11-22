<script lang="ts">
  // Character stat box: a quick-look card rendered from the pack-shaped
  // sheet data, pack-agnostic — computed values first, then scalar data
  // fields (one nesting level flattened). The full sheet lives in the
  // creator; this is the at-a-glance box.
  import Icon from "./Icon.svelte";
  import { rollDice } from "../lib/api";
  import { expandModifier, modifierTemplateFor, doubleDice } from "../lib/dice";
  import { appState } from "../lib/appstate.svelte";

  let {
    name = "",
    computed = {},
    data = {},
    system = "",
    onOpenSheet = undefined,
  }: {
    name?: string;
    computed?: Record<string, unknown>;
    data?: Record<string, unknown>;
    system?: string;
    onOpenSheet?: () => void;
  } = $props();

  interface Row { label: string; value: string; computed: boolean }

  interface Attack { name: string; bonus: string; damage: string }

  // Partitions a data.attacks list: well-formed entries become buttons,
  // anything else renders as plain text so no declared data is dropped.
  // Returns null when the value is not an attacks list at all.
  function splitAttacks(v: unknown): { valid: Attack[]; invalid: string[] } | null {
    if (!Array.isArray(v)) return null;
    const valid: Attack[] = [];
    const invalid: string[] = [];
    for (const e of v) {
      if (e !== null && typeof e === "object" && !Array.isArray(e)) {
        const r = e as Record<string, unknown>;
        if (typeof r.name === "string" && r.name &&
            (r.bonus === undefined || typeof r.bonus === "string") &&
            (r.damage === undefined || typeof r.damage === "string")) {
          valid.push({ name: r.name, bonus: typeof r.bonus === "string" ? r.bonus : "+0", damage: typeof r.damage === "string" ? r.damage : "" });
          continue;
        }
      }
      try {
        invalid.push(typeof e === "string" ? e : JSON.stringify(e) ?? String(e));
      } catch {
        invalid.push(String(e));
      }
    }
    return { valid, invalid };
  }

  function text(v: unknown): string {
    if (v === null || v === undefined) return "—";
    if (Array.isArray(v)) return v.map(String).join(", ") || "—";
    if (typeof v === "object") {
      const entries = Object.entries(v as Record<string, unknown>);
      if (entries.every(([, x]) => typeof x !== "object")) {
        return entries.map(([k, x]) => `${k} ${String(x)}`).join(" · ");
      }
      return `${entries.length} entries`;
    }
    return String(v);
  }

  const split = $derived(splitAttacks((data ?? {}).attacks));
  const attacks = $derived(split?.valid ?? []);

  const rows = $derived<Row[]>([
    ...Object.entries(computed ?? {}).map(([k, v]) => ({ label: k, value: text(v), computed: true })),
    ...Object.entries(data ?? {}).flatMap(([k, v]): Row[] => {
      if (k === "attacks" && split) {
        return split.invalid.map((s) => ({ label: "attacks", value: s, computed: false }));
      }
      if (v !== null && typeof v === "object" && !Array.isArray(v)) {
        return Object.entries(v as Record<string, unknown>)
          .filter(([, x]) => x === null || typeof x !== "object" || Array.isArray(x))
          .map(([sk, sv]) => ({ label: `${k}.${sk}`, value: text(sv), computed: false }));
      }
      return [{ label: k, value: text(v), computed: false }];
    }),
  ].slice(0, 14));

  // Which attack buttons the pack's dice block enables. A pack without
  // a modifier mapping gets plain text rows instead of dead buttons.
  let attackModes = $state<{ roll: boolean; adv: boolean; dis: boolean }>({ roll: false, adv: false, dis: false });
  $effect(() => {
    void system;
    void attacks;
    attackModes = { roll: false, adv: false, dis: false };
    if (!attacks || attacks.length === 0) return;
    let cancelled = false;
    void (async () => {
      const [base, adv, dis] = await Promise.all([
        modifierTemplateFor(system || null, "base"),
        modifierTemplateFor(system || null, "advantage"),
        modifierTemplateFor(system || null, "disadvantage"),
      ]);
      if (!cancelled) attackModes = { roll: !!base, adv: !!adv, dis: !!dis };
    })();
    return () => { cancelled = true; };
  });

  // One click rolls hit and damage and posts both to the shared log.
  // A natural 20 on the kept d20 doubles every damage die (2024 crit).
  let attackBusy = $state(false);
  let attackResults = $state<Record<number, string>>({});
  async function rollAttack(ai: number, mode: "roll" | "advantage" | "disadvantage") {
    const a = attacks?.[ai];
    if (!a || attackBusy) return;
    const template = await modifierTemplateFor(system || null, mode === "roll" ? "base" : mode);
    if (!template) return;
    attackBusy = true;
    try {
      const atk = await rollDice({ expression: expandModifier(template, a.bonus), shared: true });
      const faces = (atk as any)?.result?.faces ?? (atk as any)?.faces ?? [];
      const kept = (Array.isArray(faces) ? faces : []).filter((f: any) => f?.kept !== false);
      const best = Math.max(...kept.map((f: any) => Number(f?.value ?? 0)), 0);
      const crit = best >= 20;
      const atkTotal = (atk as any)?.result?.total ?? (atk as any)?.total;
      appState.diceLog = [...appState.diceLog, (atk as any)?.roll ?? atk].slice(-20);
      let text = `${a.name} ${atkTotal}`;
      if (a.damage) {
        const dmgExpr = crit ? doubleDice(a.damage) : a.damage;
        const dmg = await rollDice({ expression: dmgExpr, shared: true });
        const dmgTotal = (dmg as any)?.result?.total ?? (dmg as any)?.total;
        appState.diceLog = [...appState.diceLog, (dmg as any)?.roll ?? dmg].slice(-20);
        text += ` · ${dmgTotal}${crit ? " crit!" : ""}`;
      } else if (crit) {
        text += " crit!";
      }
      attackResults = { ...attackResults, [ai]: text };
      appState.rollStatus = text;
    } catch (e: any) {
      attackResults = { ...attackResults, [ai]: String(e?.message ?? "roll failed") };
    } finally {
      attackBusy = false;
    }
  }
</script>

<aside class="statbox" aria-label={name ? `${name} at a glance` : "Character at a glance"}>
  <header class="statbox__head">
    <Icon name="user" size={14} />
    <span class="statbox__name">{name || "Character"}</span>
  </header>
  <dl class="statbox__rows">
    {#each rows as r}
      <div class="statbox__row" class:is-computed={r.computed}>
        <dt>{r.label}</dt>
        <dd>{r.value}</dd>
      </div>
    {/each}
  </dl>
  {#if attacks && attacks.length > 0}
    <div class="attacks" role="group" aria-label="Attacks">
      {#each attacks as a, i}
        <div class="attack">
          <div class="attack__head">
            {#if attackModes.roll}
              <button class="btn btn--sm attack__name" disabled={attackBusy} onclick={() => void rollAttack(i, "roll")} title={`Roll ${a.name}: attack and damage`}>{a.name}</button>
            {:else}
              <span class="attack__name attack__name--plain">{a.name}</span>
            {/if}
            {#if attackModes.adv}
              <button class="btn btn--sm" disabled={attackBusy} onclick={() => void rollAttack(i, "advantage")} title={`Roll ${a.name} with advantage`} aria-label={`Roll ${a.name} with advantage`}>Adv</button>
            {/if}
            {#if attackModes.dis}
              <button class="btn btn--sm" disabled={attackBusy} onclick={() => void rollAttack(i, "disadvantage")} title={`Roll ${a.name} with disadvantage`} aria-label={`Roll ${a.name} with disadvantage`}>Dis</button>
            {/if}
          </div>
          <div class="attack__detail mono">{a.bonus}{a.damage ? ` · ${a.damage}` : ""}</div>
          {#if attackResults[i]}
            <div class="attack__result" role="status">{attackResults[i]}</div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
  {#if onOpenSheet}
    <button class="btn btn--sm" onclick={onOpenSheet}>Open full sheet</button>
  {/if}
</aside>

<style>
  .statbox {
    float: inline-end;
    width: min(17rem, 100%);
    margin: 0 0 var(--space-4) var(--space-4);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    box-shadow: var(--shadow-2);
    padding: var(--space-3);
  }
  .statbox__head { display: flex; align-items: center; gap: var(--space-2); font-weight: var(--weight-bold); font-size: var(--text-sm); margin-block-end: var(--space-2); }
  .statbox__name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .statbox__rows { margin: 0; display: flex; flex-direction: column; gap: 2px; }
  .statbox__row { display: flex; justify-content: space-between; gap: var(--space-2); font-size: var(--text-xs); }
  .statbox__row dt { color: var(--fg-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .statbox__row dd { margin: 0; font-variant-numeric: tabular-nums; text-align: end; overflow-wrap: anywhere; }
  .statbox__row.is-computed dd { font-weight: var(--weight-semibold); }
  .attacks { display: flex; flex-direction: column; gap: var(--space-2); margin-block-start: var(--space-3); padding-block-start: var(--space-2); border-block-start: 1px solid var(--border-subtle); }
  .attack__head { display: flex; align-items: center; gap: var(--space-1); }
  .attack__name { font-weight: var(--weight-semibold); font-size: var(--text-sm); }
  button.attack__name { color: var(--fg-default); text-align: start; }
  .attack__name--plain { font-size: var(--text-sm); }
  .attack__detail { font-size: var(--text-2xs); color: var(--fg-subtle); }
  .attack__result { font-size: var(--text-xs); font-weight: var(--weight-semibold); }
  .statbox .btn { margin-block-start: var(--space-2); }
  .attack .btn { margin-block-start: 0; }
</style>
