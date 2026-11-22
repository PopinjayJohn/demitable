import { describe, expect, it } from "vitest";
import { buildRoute, parseRoute } from "./router";

describe("router", () => {
  it("round-trips every view", () => {
    const cases = [
      ["wiki", "home", null, "/"],
      ["wiki", "explorer", null, "/wiki/explorer"],
      ["wiki", "viewer", "u1", "/wiki/viewer?note=u1"],
      ["wiki", "editor", "u1", "/wiki/editor?note=u1"],
      ["wiki", "player", null, "/wiki/player"],
      ["wiki", "chat", null, "/wiki/chat"],
      ["vtt", "tabletop", null, "/vtt"],
      ["creator", "characters", null, "/creator"],
    ] as const;
    for (const [group, view, note, url] of cases) {
      expect(buildRoute(group as any, view as any, note)).toBe(url);
      const parsed = parseRoute(new URL(url, "http://x").pathname, new URL(url, "http://x").search);
      expect(parsed).not.toBeNull();
      expect(parsed!.group).toBe(group);
      if (group === "wiki") expect(parsed!.view).toBe(view);
      expect(parsed!.noteUid).toBe(note);
    }
  });

  it("drops the note param on home", () => {
    expect(buildRoute("wiki", "home", "u1")).toBe("/");
  });

  it("rejects unknown paths", () => {
    expect(parseRoute("/nope", "")).toBeNull();
    expect(parseRoute("/wiki/nope", "")).toBeNull();
    expect(parseRoute("/wiki/viewer/extra", "")).toBeNull();
    expect(parseRoute("/vtt/extra", "")).toBeNull();
    expect(parseRoute("/api/v1/notes", "")).toBeNull();
  });

  it("parses the bare wiki root and empty note params", () => {
    expect(parseRoute("/wiki", "")).toEqual({ group: "wiki", view: "home", noteUid: null });
    expect(parseRoute("/wiki/viewer", "?note=")).toEqual({ group: "wiki", view: "viewer", noteUid: null });
  });
});
