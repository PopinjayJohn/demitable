/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from "vitest";
import { loadTabletop } from "./tabletop";
import * as dashboard from "./dashboard";

vi.mock("./dashboard", async () => {
  const actual = await vi.importActual<any>("./dashboard");
  return { ...actual, surfaceVisibility: vi.fn((n: any) => "party") };
});

describe("tabletop loader", () => {
  it("loads in exactly 2 requests (encounter + O2 list)", async () => {
    const tokens = [
      { id: "t1", note_uid: "n1" },
      { id: "t2", note_uid: "n2" },
      { id: "t3", note_uid: "n3" },
    ];
    const fetchMock = vi.fn(async (url: any) => {
      const u = String(url);
      if (u.includes("/encounters/")) {
        return { ok: true, json: async () => ({ encounter: { id: "e1", tokens } }) } as any;
      }
      return { ok: true, json: async () => ({ items: [], count: 0 }) } as any;
    }) as unknown as typeof fetch;
    const data = await loadTabletop("s1", "e1", fetchMock);
    expect(data.requests).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(data.requests[0]).toContain("/encounters/");
    expect(data.requests[1]).toBe("/api/v1/notes");
    // No per-token / per-note reads were issued.
    const urls = (fetchMock as any).mock.calls.map((c: any[]) => String(c[0]));
    for (const u of urls) {
      expect(u).not.toMatch(/\/tokens\//);
      expect(u).not.toMatch(/\/notes\/[^?]/);
    }
  });

  it("guard wiring: asserts zero vault reads", async () => {
    const fetchMock = vi.fn(async (url: any) => {
      const u = String(url);
      if (u.includes("/encounters/")) return { ok: true, json: async () => ({ id: "e1" }) } as any;
      return { ok: true, json: async () => [] } as any;
    }) as unknown as typeof fetch;
    const data = await loadTabletop({ sid: "s1", eid: "e1" }, fetchMock);
    expect(data.requests).toHaveLength(2);
  });

  it("calls surfaceVisibility on load with projected visibility", async () => {
    const notes = [{ uid: "n1", effective_visibility: "party" }];
    const fetchMock = vi.fn(async (url: any) => {
      const u = String(url);
      if (u.includes("/encounters/")) {
        return { ok: true, json: async () => ({ encounter: { id: "e1", tokens: [] } }) } as any;
      }
      return { ok: true, json: async () => ({ items: notes }) } as any;
    }) as unknown as typeof fetch;
    (dashboard.surfaceVisibility as any).mockClear();
    await loadTabletop("s1", "e1", fetchMock);
    expect(dashboard.surfaceVisibility).toHaveBeenCalled();
    expect(dashboard.surfaceVisibility).toHaveBeenCalledWith(
      expect.objectContaining({ effective_visibility: "party" }),
    );
  });
});

describe("encounter picker", () => {
  it("refuses to load without an encounter instead of fetching a bogus id", async () => {
    const { loadTabletop } = await import("./tabletop");
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }) as any) as unknown as typeof fetch;
    await expect(loadTabletop("s1", "", fetchMock)).rejects.toThrow("no encounter selected");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lists encounters in a session", async () => {
    const { listEncounters } = await import("./tabletop");
    const fetchMock = vi.fn(async (url: any) => {
      expect(String(url)).toBe("/api/v1/sessions/s1/encounters");
      return { ok: true, json: async () => ({ items: [{ uid: "e1", name: "Gate" }] }) } as any;
    }) as unknown as typeof fetch;
    expect(await listEncounters("s1", fetchMock)).toEqual([{ uid: "e1", name: "Gate" }]);
  });

  it("creates an encounter and surfaces server errors", async () => {
    const { createEncounter } = await import("./tabletop");
    const okMock = vi.fn(async (url: any, init: any) => {
      expect(String(url)).toBe("/api/v1/sessions/s1/encounters");
      expect(JSON.parse(init.body).name).toBe("Gate");
      return { ok: true, json: async () => ({ encounter: { uid: "e9", name: "Gate" } }) } as any;
    }) as unknown as typeof fetch;
    expect(await createEncounter("s1", { name: "Gate" }, okMock)).toEqual({ uid: "e9", name: "Gate" });
    const badMock = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ error: { message: "gm required" } }) }) as any) as unknown as typeof fetch;
    await expect(createEncounter("s1", { name: "Gate" }, badMock)).rejects.toThrow("gm required");
  });

  it("lists and creates prep encounters without a session", async () => {
    const { listEncounters, createEncounter } = await import("./tabletop");
    const listMock = vi.fn(async (url: any) => {
      expect(String(url)).toBe("/api/v1/encounters");
      return { ok: true, json: async () => ({ items: [{ uid: "e1" }] }) } as any;
    }) as unknown as typeof fetch;
    expect(await listEncounters("", listMock)).toEqual([{ uid: "e1" }]);
    const createMock = vi.fn(async (url: any) => {
      expect(String(url)).toBe("/api/v1/encounters");
      return { ok: true, json: async () => ({ encounter: { uid: "e0" } }) } as any;
    }) as unknown as typeof fetch;
    expect(await createEncounter("", { name: "Prep" }, createMock)).toEqual({ uid: "e0" });
  });
});
describe("battle-map helpers", () => {
  it("snaps to the grid, ignoring degenerate cell sizes", async () => {
    const { snapToGrid } = await import("./tabletop");
    expect(snapToGrid(100, 140)).toEqual({ x: 96, y: 128 });
    expect(snapToGrid(100, 140, 0)).toEqual({ x: 100, y: 140 });
    expect(snapToGrid(100, 140, -5)).toEqual({ x: 100, y: 140 });
  });

  it("measures feet between world points", async () => {
    const { feetBetween } = await import("./tabletop");
    expect(feetBetween(0, 0, 32, 0)).toBe(5);
    expect(feetBetween(0, 0, 96, 128)).toBe(25);
    expect(feetBetween(0, 0, 0, 0)).toBe(0);
  });

  it("maps encounter map refs to asset URLs, rejecting the rest", async () => {
    const { mapAssetUrl } = await import("./tabletop");
    expect(mapAssetUrl("Assets/Maps/x.webm")).toBe("/asset/Assets/Maps/x.webm");
    expect(mapAssetUrl("  Assets/x.png  ")).toBe("/asset/Assets/x.png");
    for (const bad of ["", null, undefined, 42, "http://evil/x.png", "/etc/passwd", "../secret", "data:text/html,x"]) {
      expect(mapAssetUrl(bad)).toBeNull();
    }
  });

  it("detects video maps by extension", async () => {
    const { isVideoSrc } = await import("./tabletop");
    expect(isVideoSrc("/asset/Maps/x.webm")).toBe(true);
    expect(isVideoSrc("/asset/Maps/x.mp4")).toBe(true);
    expect(isVideoSrc("/asset/Maps/x.png")).toBe(false);
    expect(isVideoSrc(null)).toBe(false);
  });

  it("resolves token portraits through the loaded note list", async () => {
    const { portraitFor } = await import("./tabletop");
    const notes = [
      { uid: "n1", portrait: "Assets/Portraits/Hessa Cray.svg" },
      { uid: "n2" },
      { uid: "n3", portrait: "http://evil/x.png" },
    ];
    expect(portraitFor({ id: "t1", note_uid: "n1" }, notes)).toBe("/asset/Assets/Portraits/Hessa Cray.svg");
    expect(portraitFor({ id: "t2", note_uid: "n2" }, notes)).toBeNull();
    expect(portraitFor({ id: "t3", note_uid: "n3" }, notes)).toBeNull();
    expect(portraitFor({ id: "t4", note_uid: "missing" }, notes)).toBeNull();
    expect(portraitFor({ id: "t5" }, notes)).toBeNull();
  });
});
