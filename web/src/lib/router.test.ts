import { describe, expect, it } from "vitest";
import { buildRoute, encodeNotePath, parseRoute } from "./router";

describe("router", () => {
  it("builds folder URLs for notes (viewer is the default action)", () => {
    expect(buildRoute("wiki", "viewer", "u1", "Notes/World/X.md")).toBe("/wiki/Notes/World/X");
    expect(buildRoute("wiki", "editor", "u1", "Notes/World/X.md")).toBe("/wiki/Notes/World/X?edit");
    expect(buildRoute("wiki", "home", null)).toBe("/");
    expect(buildRoute("wiki", "explorer", null)).toBe("/wiki/explorer");
    expect(buildRoute("vtt", "tabletop" as any, null)).toBe("/vtt");
  });

  it("falls back to the uid form until the path is known", () => {
    expect(buildRoute("wiki", "viewer", "u1")).toBe("/wiki/viewer?note=u1");
    expect(buildRoute("wiki", "editor", "u1")).toBe("/wiki/editor?note=u1");
    expect(buildRoute("wiki", "viewer", null)).toBe("/wiki/viewer");
  });

  it("parses folder paths with viewer as the default", () => {
    expect(parseRoute("/wiki/Notes/World/X", "")).toEqual({
      group: "wiki", view: "viewer", noteUid: null, notePath: "Notes/World/X", edit: false,
    });
    // A stale suffixed bookmark still parses (canonicalised on load).
    expect(parseRoute("/wiki/Notes/World/X.md", "")?.notePath).toBe("Notes/World/X.md");
    expect(parseRoute("/wiki/Notes/World/X", "?edit")).toEqual({
      group: "wiki", view: "editor", noteUid: null, notePath: "Notes/World/X", edit: true,
    });
    // Deep SRD paths survive.
    expect(parseRoute("/wiki/compendium/bestiary/aberration/aboleth-xmm", "")?.notePath)
      .toBe("compendium/bestiary/aberration/aboleth-xmm");
  });

  it("keeps reserved views and legacy uid links", () => {
    expect(parseRoute("/wiki/explorer", "")).toEqual({
      group: "wiki", view: "explorer", noteUid: null, notePath: null, edit: false,
    });
    expect(parseRoute("/wiki/viewer", "?note=u1")).toEqual({
      group: "wiki", view: "viewer", noteUid: "u1", notePath: null, edit: false,
    });
    expect(parseRoute("/", "")?.view).toBe("home");
  });

  it("rejects unknown paths", () => {
    expect(parseRoute("/nope", "")).toBeNull();
    expect(parseRoute("/wiki/nope/extra/deep", "")).not.toBeNull();
    expect(parseRoute("/vtt/extra", "")).toBeNull();
    expect(parseRoute("/api/v1/notes", "")).toBeNull();
  });

  it("parses the bare wiki root and empty note params", () => {
    expect(parseRoute("/wiki", "")).toEqual({ group: "wiki", view: "home", noteUid: null, notePath: null, edit: false });
    expect(parseRoute("/wiki/viewer", "?note=")).toEqual({ group: "wiki", view: "viewer", noteUid: null, notePath: null, edit: false });
  });

  it("encodes each path segment", () => {
    expect(encodeNotePath("Notes/World/The Drowned Quarter.md")).toBe("Notes/World/The%20Drowned%20Quarter.md");
  });
});
