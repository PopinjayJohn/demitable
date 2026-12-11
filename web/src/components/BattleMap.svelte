<script lang="ts" module>
  declare global {
    interface Window { __battlemap?: Record<string, unknown> }
  }
</script>

<script lang="ts">
  // Real-time battle map (ADR-0068): PixiJS, lazily loaded so readers
  // never pay for the renderer. Tokens are intents: every move and HP
  // change goes through the session endpoints, and the server decides
  // what each caller may see. No per-note reads on any path.
  import { onMount } from "svelte";
  import { loadTabletop, moveToken, setTokenHP, addToken, snapToGrid, feetBetween, mapAssetUrl, isVideoSrc, portraitFor, type TabletopToken, type TabletopEncounter } from "../lib/tabletop";
  import { authHeaders } from "../lib/auth";
  import { appState } from "../lib/appstate.svelte";

  let {
    sid = "",
    eid = "",
    displayMode = false,
    cellPx = 32,
    feetPerCell = 5,
  }: {
    sid?: string;
    eid?: string;
    displayMode?: boolean;
    cellPx?: number;
    feetPerCell?: number;
  } = $props();

  const CELL = $derived(cellPx > 0 ? cellPx : 32);
  const FEET = $derived(feetPerCell > 0 ? feetPerCell : 5);

  let canvas: HTMLCanvasElement | null = null;
  let status = $state("loading renderer…");
  let encounter = $state<TabletopEncounter | null>(null);
  let selectedId = $state<string | null>(null);
  let showRanges = $state(true);
  let snapOn = $state(true);
  let busy = $state(false);
  /** Live scene: refresh, drop, HP and overlay entry points owned by Pixi. */
  interface SceneApi {
    refresh(): Promise<void>;
    dropAt(clientX: number, clientY: number, rect: DOMRect, noteUid: string): Promise<void>;
    adjustHp(delta: number): Promise<string>;
    drawRanges(): void;
  }
  let scene = $state<SceneApi | null>(null);

  const selected = $derived((encounter?.tokens ?? []).find((t) => String(t.id) === selectedId) ?? null);
  const selectedHp = $derived(typeof (selected as any)?.hp === "number" ? ((selected as any).hp as number) : null);

  // Reload when the session or encounter changes.
  $effect(() => {
    void sid;
    void eid;
    void scene?.refresh();
  });

  // Re-render selection overlays (ring + range circles).
  $effect(() => {
    void selectedId;
    void showRanges;
    scene?.drawRanges();
  });


  onMount(() => {
    let destroyed = false;
    let app: any = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let world: any = null;
    let tokenLayer: any = null;
    let fogLayer: any = null;
    let PIXI: any = null;
    let rulerLayer: any = null;
    let mapLayer: any = null;
    let mapVideo: HTMLVideoElement | null = null;
    let mapSprite: any = null;
    let loadedMapUrl: string | null = null;
    let GRID_W = CELL * 24;
    let GRID_H = CELL * 16;
    const tokenViews = new Map<string, any>();
    // Portrait art: resolved from the O2 note list the loader already
    // fetched (same payload as the board, no per-token reads). Textures
    // are fetched with the caller's bearer token via blob object URLs —
    // <img>/Texture URL loads cannot send Authorization headers — and
    // cached per asset URL for the life of the scene.
    const portraitTex = new Map<string, any>();
    const portraitInflight = new Map<string, Promise<any>>();
    let portraitNotes: Array<Record<string, unknown>> = [];
    const deltas: number[] = [];
    let lastFrame = performance.now();
    let frames = 0;
    const reduceMotion = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    function worldPoint(e: { global: { x: number; y: number } }) {
      return world.toLocal(e.global);
    }

    async function refresh() {
      if (destroyed || !sid || !eid) return;
      try {
        const data = await loadTabletop(sid, eid);
        encounter = data.encounter;
        portraitNotes = Array.isArray(data.notes) ? (data.notes as Array<Record<string, unknown>>) : [];
        syncTokens();
        drawFog();
        await loadMap();
        status = "live";
      } catch (e: any) {
        status = "load failed: " + (e?.message ?? e);
      }
    }

    function tokenLabel(t: TabletopToken): string {
      const n = String((t as any).name ?? t.uid ?? t.note_uid ?? t.id ?? "?");
      return n.slice(0, 2).toUpperCase();
    }

    async function getPortraitTex(url: string): Promise<any> {
      const hit = portraitTex.get(url);
      if (hit) return hit;
      const flying = portraitInflight.get(url);
      if (flying) return flying;
      const p = (async () => {
        const res = await fetch(url, { headers: authHeaders(), credentials: "same-origin" });
        if (!res.ok) throw new Error(`portrait: ${res.status}`);
        const blob = await res.blob();
        return PIXI.Texture.from(URL.createObjectURL(blob));
      })();
      portraitInflight.set(url, p);
      try {
        const tex = await p;
        portraitTex.set(url, tex);
        return tex;
      } finally {
        portraitInflight.delete(url);
      }
    }

    // Token art: the linked note's portrait, cropped to a disc. The disc
    // and initials stay underneath as the loading/failure fallback (and
    // the 1 px disc edge reads as the token border), so a missing or
    // forbidden portrait degrades to the current look, never a blank.
    async function attachPortrait(c: any, t: TabletopToken) {
      const url = portraitFor(t, portraitNotes);
      if ((c as any).__portraitUrl === url) return;
      const old = (c as any).__portrait;
      if (old) {
        try { c.removeChild(old); } catch {}
        try { old.destroy({ children: true }); } catch {}
        (c as any).__portrait = null;
      }
      (c as any).__portraitUrl = url;
      if ((c as any).__label) (c as any).__label.visible = !url;
      if (!url) return;
      try {
        const tex = await getPortraitTex(url);
        if (destroyed || (c as any).__portraitUrl !== url) return;
        const holder = new PIXI.Container();
        const spr = new PIXI.Sprite(tex);
        spr.scale.set(30 / Math.max(1, Math.min(tex.width || 30, tex.height || 30)));
        spr.anchor.set(0.5);
        const cut = new PIXI.Graphics();
        cut.circle(0, 0, 14);
        cut.fill({ color: 0xffffff });
        holder.addChild(spr);
        holder.addChild(cut);
        spr.mask = cut;
        c.addChildAt(holder, 1);
        if ((c as any).__label) (c as any).__label.visible = false;
        (c as any).__portrait = holder;
      } catch { /* fallback disc stays */ }
    }

    function syncTokens() {
      if (!tokenLayer) return;
      const seen = new Set<string>();
      for (const t of encounter?.tokens ?? []) {
        if (!t.id) continue;
        seen.add(String(t.id));
        let c = tokenViews.get(String(t.id));
        if (!c) {
          c = buildToken(t);
          tokenViews.set(String(t.id), c);
          tokenLayer.addChild(c);
        }
        c.position.set(Number((t as any).x ?? 0), Number((t as any).y ?? 0));
        c.alpha = (t as any).hidden ? 0.35 : 1;
        void attachPortrait(c, t);
        const ring = (c as any).__ring;
        if (ring) ring.visible = String(t.id) === selectedId;
        const hp = (c as any).__hp;
        if (hp) {
          const v = (t as any).hp;
          hp.text = typeof v === "number" ? `HP ${v}` : "";
          hp.visible = typeof v === "number";
        }
      }
      for (const [id, c] of [...tokenViews]) {
        if (!seen.has(id)) {
          tokenLayer.removeChild(c);
          c.destroy({ children: true });
          tokenViews.delete(id);
        }
      }
      if (selectedId !== null && !seen.has(selectedId)) selectedId = null;
    }

    function buildToken(t: TabletopToken): any {
      const P = PIXI;
      const c = new P.Container();
      const body = new P.Graphics();
      body.circle(0, 0, 15);
      body.fill({ color: (t as any).hidden ? 0x5a5348 : 0x2f5d9e });
      body.stroke({ color: 0xece7df, width: 2 });
      c.addChild(body);
      const ring = new P.Graphics();
      ring.circle(0, 0, 20);
      ring.stroke({ color: 0xd4a94a, width: 3 });
      ring.visible = false;
      c.addChild(ring);
      (c as any).__ring = ring;
      const label = new P.Text({ text: tokenLabel(t), style: { fontSize: 12, fill: 0xece7df, fontWeight: "bold" } });
      label.anchor.set(0.5);
      c.addChild(label);
      (c as any).__label = label;
      const hp = new P.Text({ text: "", style: { fontSize: 11, fill: 0xffffff } });
      hp.anchor.set(0.5, -1.4);
      hp.visible = false;
      c.addChild(hp);
      (c as any).__hp = hp;
      const interact = !displayMode;
      c.eventMode = interact ? "static" : "none";
      c.cursor = interact ? "grab" : "default";
      (c as any).__drag = null;
      c.on("pointerdown", (e: any) => {
        if (displayMode) return;
        selectedId = String(t.id);
        (c as any).__drag = { sx: e.global.x, sy: e.global.y, moved: false };
        c.cursor = "grabbing";
        e.stopPropagation?.();
      });
      const finish = async (e: any, commit: boolean) => {
        const d = (c as any).__drag;
        (c as any).__drag = null;
        c.cursor = interact ? "grab" : "default";
        clearRuler();
        if (!d) return;
        if (!commit || !d.moved || !sid || !eid) {
          await refresh();
          return;
        }
        const p = worldPoint(e);
        let nx = Math.round(p.x);
        let ny = Math.round(p.y);
        if (snapOn) {
          const s = snapToGrid(nx, ny, CELL);
          nx = s.x;
          ny = s.y;
        }
        busy = true;
        try {
          await moveToken(sid, eid, String(t.id), nx, ny);
          status = "moved";
        } catch (err: any) {
          status = "move rejected: " + (err?.message ?? err);
        } finally {
          busy = false;
        }
        await refresh();
      };
      c.on("pointerup", (e: any) => void finish(e, true));
      c.on("pointerupoutside", (e: any) => void finish(e, true));
      c.on("globalpointermove", (e: any) => {
        const d = (c as any).__drag;
        if (!d) return;
        if (Math.abs(e.global.x - d.sx) + Math.abs(e.global.y - d.sy) > 6) d.moved = true;
        if (!d.moved) return;
        const p = worldPoint(e);
        c.position.set(p.x, p.y);
        const home = tokenHome(String(t.id));
        if (home) drawRuler(home.x, home.y, c.position.x, c.position.y);
      });
      return c;
    }

    function tokenHome(id: string): { x: number; y: number } | null {
      const t = (encounter?.tokens ?? []).find((x) => String(x.id) === id) as any;
      if (!t) return null;
      return { x: Number(t.x ?? 0), y: Number(t.y ?? 0) };
    }

    function drawRuler(x1: number, y1: number, x2: number, y2: number) {
      if (!rulerLayer) return;
      const P = PIXI;
      rulerLayer.removeChildren().forEach((k: any) => k.destroy());
      const g = new P.Graphics();
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.stroke({ color: 0xd4a94a, width: 2, dash: [6, 4] });
      rulerLayer.addChild(g);
      const ft = Math.round(feetBetween(x1, y1, x2, y2, CELL, FEET));
      const label = new P.Text({ text: `${ft} ft`, style: { fontSize: 13, fill: 0xd4a94a, fontWeight: "bold" } });
      label.position.set((x1 + x2) / 2 + 8, (y1 + y2) / 2 - 20);
      rulerLayer.addChild(label);
    }

    function clearRuler() {
      if (!rulerLayer) return;
      rulerLayer.removeChildren().forEach((k: any) => k.destroy());
    }

    // Fog of war: a dark overlay with soft holes punched at visible
    // tokens, composited on an offscreen 2D canvas and uploaded as a
    // texture. (A Graphics mask cannot express holes, and the previous
    // attempt — mask geometry only at tokens — inverted the fog into a
    // black disc around each token.) Rebuilt on refresh (<=1 Hz); the
    // overlay lives in world space so it pans and zooms with the board.
    let fogSprite: any = null;
    function drawFog() {
      if (!fogLayer) return;
      if (fogSprite) {
        try { fogLayer.removeChild(fogSprite); } catch {}
        try { fogSprite.texture?.destroy(true); } catch {}
        try { fogSprite.destroy(); } catch {}
        fogSprite = null;
      }
      const cv = document.createElement("canvas");
      cv.width = GRID_W;
      cv.height = GRID_H;
      const ctx = cv.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "rgba(0,0,0,0.72)";
      ctx.fillRect(0, 0, GRID_W, GRID_H);
      ctx.globalCompositeOperation = "destination-out";
      for (const t of encounter?.tokens ?? []) {
        if ((t as any).hidden) continue;
        const x = Number((t as any).x ?? 0);
        const y = Number((t as any).y ?? 0);
        const r = 130;
        const g = ctx.createRadialGradient(x, y, r * 0.55, x, y, r);
        g.addColorStop(0, "rgba(0,0,0,1)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      try {
        fogSprite = new PIXI.Sprite(PIXI.Texture.from(cv));
        fogLayer.addChild(fogSprite);
      } catch { /* board stays unfogged rather than broken */ }
    }

    function drawRanges() {
      for (const [, c] of tokenViews) {
        const old = (c as any).__ranges;
        if (old) {
          c.removeChild(old);
          old.destroy();
          (c as any).__ranges = null;
        }
      }
      if (!showRanges) return;
      const P = PIXI;
      for (const [id, c] of tokenViews) {
        if (id !== selectedId) continue;
        const g = new P.Graphics();
        for (let r = 1; r <= 6; r++) {
          g.circle(0, 0, (r * 5 * CELL) / FEET);
          g.stroke({ color: 0x9bb8e0, width: 1, alpha: 0.7 });
        }
        (c as any).__ranges = g;
        c.addChildAt(g, 0);
      }
    }


    // Map backdrop (image or muted autoplay video). Reloads when the
    // encounter's map changes. Muted autoplay (decision: always muted);
    // under reduced motion the first frame shows and video never plays.
    function addMapSprite(tex: any, w: number, h: number) {
      const spr = new PIXI.Sprite(tex);
      const fit = Math.max(w / (tex.width || w), h / (tex.height || h));
      spr.scale.set(fit);
      mapLayer.addChildAt(spr, 1);
      return spr;
    }
    async function loadMap() {
      const mapUrl = mapAssetUrl((encounter as any)?.map ?? null);
      if (mapUrl === loadedMapUrl) return;
      if (mapSprite) {
        try { mapLayer.removeChild(mapSprite); } catch {}
        try { mapSprite.destroy?.({ children: true }); } catch {}
        mapSprite = null;
      }

      if (isVideoSrc(mapUrl)) {
        const videoEl = document.createElement("video");
        videoEl.muted = true;
        videoEl.loop = true;
        videoEl.preload = "auto";
        try { (videoEl as any).playsInline = true; } catch {}
        videoEl.src = mapUrl;
        mapVideo = videoEl;
        try {
          const tex = PIXI.Texture.from(videoEl as any);
          mapSprite = addMapSprite(tex, GRID_W, GRID_H);
          loadedMapUrl = mapUrl;
          (window as any).__battlemapMapLoaded = true;
          if (!reduceMotion) await videoEl.play().catch(() => {});
        } catch { /* image-less grid stands in */ }
        return;
      }
      try {
        const tex = await PIXI.Assets.load(mapUrl);
        mapSprite = addMapSprite(tex, GRID_W, GRID_H);
        loadedMapUrl = mapUrl;
        (window as any).__battlemapMapLoaded = true;
      } catch { /* image-less grid stands in */ }
    }

    async function boot() {
      try {
        PIXI = await import("pixi.js");
        (window as any).__PIXI = PIXI;
        const cv = canvas;
        if (!cv) return;
        const app = new PIXI.Application();
        await app.init({
          canvas: cv,
          width: Math.floor(cv.clientWidth || 800),
          height: Math.floor(cv.clientHeight || 600),
          background: 0x141310,
          antialias: true,
          resolution: Math.min(window.devicePixelRatio || 1, 2),
        });
        (window as any).__pixiApp = app;
        world = new PIXI.Container();
        mapLayer = new PIXI.Container();
        tokenLayer = new PIXI.Container();
        fogLayer = new PIXI.Container();
        rulerLayer = new PIXI.Container();
        world.addChild(mapLayer);
        world.addChild(tokenLayer);
        world.addChild(fogLayer);
        world.addChild(rulerLayer);
        app.stage.addChild(world);

        // Fog (darkness with holes at visible tokens) is painted by
        // drawFog into fogLayer on every refresh.
        const GRID_W = CELL * 24;
        const GRID_H = CELL * 16;

        // Default ground: procedural grass so the board reads as terrain
        // even with no map image. Seeded, so every client paints the same
        // field; a loaded map sprite covers it (added at index 1, above).
        const grass = new PIXI.Graphics();
        grass.rect(0, 0, GRID_W, GRID_H);
        grass.fill({ color: 0x3d6b33 });
        let seed = 0x9e3779b9;
        const rnd = () => {
          seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
          let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        const blades = ["#2f5427", "#4a7d3c", "#578a44", "#35602c"];
        const n = Math.floor((GRID_W * GRID_H) / 160);
        for (let i = 0; i < n; i++) {
          const bx = rnd() * GRID_W;
          const by = rnd() * GRID_H;
          grass.rect(bx, by, 1 + rnd() * 1.5, 2 + rnd() * 4);
          grass.fill({ color: blades[Math.floor(rnd() * blades.length)] });
        }
        mapLayer.addChild(grass);

        // Grid.
        const grid = new PIXI.Graphics();
        for (let x = 0; x <= 24; x++) { grid.moveTo(x * CELL, 0); grid.lineTo(x * CELL, GRID_H); }
        for (let y = 0; y <= 16; y++) { grid.moveTo(0, y * CELL); grid.lineTo(GRID_W, y * CELL); }
        grid.stroke({ color: 0x2c4426, width: 1, alpha: 0.8 });
        mapLayer.addChild(grid);

        // Pan (background drag), pinch + wheel zoom. Pointer Events unify
        // mouse and touch; HTML5 drag-and-drop has no touch path.
        const bg = new PIXI.Graphics();
        bg.rect(-4000, -4000, 8000, 8000);
        bg.fill({ color: 0x000000, alpha: 0 });
        bg.eventMode = "static";
        world.addChildAt(bg, 0);
        const pointers = new Map<number, { x: number; y: number }>();
        let pan: { px: number; py: number; vx: number; vy: number } | null = null;
        let pinch: { d: number } | null = null;
        const applyZoom = (factor: number, cx: number, cy: number) => {
          const before = world.toLocal({ x: cx, y: cy } as any);
          const s = Math.min(4, Math.max(0.25, world.scale.x * factor));
          world.scale.set(s);
          const after = world.toLocal({ x: cx, y: cy } as any);
          world.pivot.x += (before.x - after.x) * s;
          world.pivot.y += (before.y - after.y) * s;
        };
        bg.on("pointerdown", (e: any) => {
          pointers.set(e.pointerId, { x: e.global.x, y: e.global.y });
          if (pointers.size === 1) pan = { px: e.global.x, py: e.global.y, vx: world.pivot.x, vy: world.pivot.y };
          if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) };
            pan = null;
          }
        });
        const endPointer = (e: any) => {
          pointers.delete(e.pointerId);
          if (pointers.size < 2) pinch = null;
          if (pointers.size === 0) pan = null;
        };
        bg.on("pointerup", endPointer);
        bg.on("pointerupoutside", endPointer);
        bg.on("globalpointermove", (e: any) => {
          if (!pointers.has(e.pointerId)) return;
          pointers.set(e.pointerId, { x: e.global.x, y: e.global.y });
          if (pinch && pointers.size >= 2) {
            const [a, b] = [...pointers.values()];
            const d = Math.hypot(a.x - b.x, a.y - b.y);
            if (pinch.d > 0 && d > 0) {
              applyZoom(d / pinch.d, (a.x + b.x) / 2, (a.y + b.y) / 2);
              pinch.d = d;
            }
            return;
          }
          if (pan) {
            world.pivot.x = pan.vx - (e.global.x - pan.px);
            world.pivot.y = pan.vy - (e.global.y - pan.py);
          }
        });
        cv.addEventListener("wheel", (e: WheelEvent) => {
          e.preventDefault();
          const r = cv.getBoundingClientRect();
          applyZoom(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top);
        }, { passive: false });

        // Frame meter for the perf gate (same shape as the spike probe).
        const deltas: number[] = [];
        let last = performance.now();
        let frames = 0;
        let dropped = 0;
        app.ticker.add(() => {
          const now = performance.now();
          const dt = now - last;
          last = now;
          frames++;
          if (frames > 10 && deltas.length < 240) {
            deltas.push(dt);
            if (dt > 50) dropped++;
          }
          if (deltas.length >= 240 && !(window as any).__battlemap?.ready) {
            const sorted = [...deltas].sort((a, b) => a - b);
            (window as any).__battlemap = {
              ready: true,
              renderer: ({ 1: "webgl", 2: "webgpu", 4: "canvas" } as Record<number, string>)[Number(app.renderer?.type)] ?? "canvas",
              p50: sorted[Math.floor(sorted.length / 2)],
              p95: sorted[Math.floor(sorted.length * 0.95)],
              frames: sorted.length,
              dropped,
            };
          }
        });
        const onVis = () => { if (document.hidden) app.ticker.stop(); else app.ticker.start(); };
        document.addEventListener("visibilitychange", onVis);

        await refresh();
        poll = setInterval(() => { void refresh(); }, 1000);
        status = "live";
        (window as any).__battlemapCleanup = () => {
          document.removeEventListener("visibilitychange", onVis);
          if (poll) clearInterval(poll);
        };
      } catch (e: any) {
        status = "renderer failed: " + (e?.message ?? e);
      }
    }
    scene = {
      refresh,
      async dropAt(clientX: number, clientY: number, rect: DOMRect, noteUid: string) {
        if (displayMode || !sid || !eid) return;
        let px = clientX - rect.left;
        let py = clientY - rect.top;
        if (world) {
          const w = world.toLocal({ x: px, y: py });
          px = w.x;
          py = w.y;
        }
        if (snapOn) {
          const sn = snapToGrid(Math.round(px), Math.round(py), CELL);
          px = sn.x;
          py = sn.y;
        }
        await addToken(sid, eid, { note_uid: noteUid, x: Math.round(px), y: Math.round(py) });
        await refresh();
      },
      async adjustHp(delta: number) {
        const t = selected as any;
        if (!t?.id || !sid || !eid || displayMode) throw new Error("no token selected");
        if (typeof t.hp !== "number") throw new Error("token has no hit points");
        const next = Math.max(0, t.hp + delta);
        await setTokenHP(sid, eid, String(t.id), Number(t.x ?? 0), Number(t.y ?? 0), next);
        await refresh();
        return `HP ${t.hp} → ${next}`;
      },
      drawRanges,
    };
    void boot();
    return () => {
      destroyed = true;
      if (poll) clearInterval(poll);
      try { mapVideo?.pause(); } catch {}
      (window as any).__battlemapCleanup?.();
    };
  });

  $effect(() => {
    void sid;
    void eid;
    scene?.drawRanges();
  });

  async function onExternalDrop(e: DragEvent) {
    if (!scene || displayMode || !sid || !eid) return;
    e.preventDefault();
    const raw = e.dataTransfer?.getData("application/x-demitable-note") ?? e.dataTransfer?.getData("text/plain") ?? "";
    let noteUid = raw;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && parsed.uid) noteUid = String(parsed.uid);
    } catch {}
    if (!noteUid) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    busy = true;
    status = "adding token…";
    try {
      await scene.dropAt(e.clientX, e.clientY, rect, noteUid);
      status = "token added";
    } catch (err: any) {
      status = "add rejected: " + (err?.message ?? err);
    } finally {
      busy = false;
    }
  }

  async function onHp(delta: number) {
    if (!scene || !selectedId || displayMode) return;
    busy = true;
    try {
      status = await scene.adjustHp(delta);
    } catch (err: any) {
      status = "hp rejected: " + (err?.message ?? err);
    } finally {
      busy = false;
    }
  }
</script>

<div class="battle" aria-label="Battle map">
  <div class="board-bar" role="toolbar" aria-label="Map controls">
    <span class="status mono" role="status">{status}</span>
    {#if selected}
      <span class="sel mono" title={String((selected as any).id)}>{String((selected as any).name ?? (selected as any).id)}</span>
      {#if selectedHp !== null}
        <span class="mono">HP {selectedHp}</span>
        <button class="btn btn--sm" disabled={displayMode || busy} onclick={() => void onHp(-1)} title="Damage 1">−1</button>
        <button class="btn btn--sm" disabled={displayMode || busy} onclick={() => void onHp(1)} title="Heal 1">+1</button>
      {/if}
    {/if}
    <button class="btn btn--sm" class:is-active={showRanges} onclick={() => (showRanges = !showRanges)} aria-pressed={showRanges} title="Toggle 5 ft range rings">Ranges</button>
    {#if encounter?.map}<span class="mono mapname" title={String(encounter.map)}>map: {String(encounter.map).split("/").pop()}</span>{/if}
  </div>
  <div class="board" role="region" aria-label="Battle map board" ondragover={(e) => e.preventDefault()} ondrop={(e) => void onExternalDrop(e)}>
    <canvas bind:this={canvas} style="touch-action: none; display: block; width: 100%; height: 100%;" aria-label="Battle map canvas"></canvas>
  </div>
</div>

<style>
  .battle { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .board-bar { display: flex; gap: var(--space-2); align-items: center; flex-wrap: wrap; padding: var(--space-1) var(--space-2); border-block-end: 1px solid var(--border-subtle); font-size: var(--text-xs); color: var(--fg-muted); }
  .board-bar .sel { font-weight: var(--weight-semibold); color: var(--fg-default); }
  .board { flex: 1; min-height: 0; position: relative; overflow: hidden; }
  .board canvas { width: 100%; height: 100%; display: block; touch-action: none; }
  .mapname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 16rem; }
</style>
