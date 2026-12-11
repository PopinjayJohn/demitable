import { describe, expect, it } from "vitest";
import { normalizeLinkPath, resolveAgainstDir, resolveLinkTarget } from "./links";

const notes = [
  { uid: "u-gate", path: "Notes/World/Locations/The Drowned Quarter.md", name: "The Drowned Quarter" },
  { uid: "u-conditions", path: "rules/conditions.md", name: "Conditions" },
  { uid: "u-aberration", path: "compendium/bestiary/aberration/aberration.md", name: "Aberration" },
  { uid: "u-aboleth", path: "compendium/bestiary/aberration/aboleth-xmm.md", name: "Aboleth" },
  { uid: "u-chuul", path: "compendium/bestiary/aberration/chuul-xmm.md", name: "Chuul" },
  { uid: "u-alert-a", path: "Notes/Compendium/Alert.md", name: "Alert" },
  { uid: "u-alert-b", path: "compendium/feats/alert-xphb.md", name: "Alert" },
];

describe("normalizeLinkPath", () => {
  it("passes vault paths through, stripping suffixes and fragments", () => {
    expect(normalizeLinkPath("rules/skills.md")).toBe("rules/skills");
    expect(normalizeLinkPath("./aberration/aberration.md")).toBe("aberration/aberration");
    expect(normalizeLinkPath("Page#Section")).toBe("Page");
    expect(normalizeLinkPath("  Notes/A  ")).toBe("Notes/A");
  });

  it("rejects externals, anchors and escapes", () => {
    for (const bad of ["", "http://evil/x", "https://x", "mailto:a@b", "#sec", "../secret", "a/../../b", "data:text/html,x"]) {
      expect(normalizeLinkPath(bad)).toBeNull();
    }
  });
});

describe("resolveAgainstDir", () => {
  it("joins relative paths lexically", () => {
    expect(resolveAgainstDir("sib", "a/b")).toBe("a/b/sib");
    expect(resolveAgainstDir("../sib", "a/b")).toBe("a/sib");
    expect(resolveAgainstDir("x", "")).toBe("x");
  });
});

describe("resolveLinkTarget", () => {
  it("resolves exact vault paths", () => {
    expect(resolveLinkTarget("rules/conditions.md", "", notes)).toBe("u-conditions");
    expect(resolveLinkTarget("rules/conditions", "", notes)).toBe("u-conditions");
    expect(resolveLinkTarget("RULES/CONDITIONS.MD", "", notes)).toBe("u-conditions");
  });

  it("resolves note-relative targets against the linking dir", () => {
    expect(resolveLinkTarget("./aboleth-xmm.md", "compendium/bestiary/aberration", notes)).toBe("u-aboleth");
    expect(resolveLinkTarget("aberration/aberration", "compendium/bestiary", notes)).toBe("u-aberration");
  });

  it("prefers the same folder, then the shortest path", () => {
    // Two notes named Alert: the same-folder one wins.
    expect(resolveLinkTarget("Alert", "Notes/Compendium", notes)).toBe("u-alert-a");
    expect(resolveLinkTarget("Alert", "compendium/feats", notes)).toBe("u-alert-b");
    // No same-folder candidate: shortest path wins.
    expect(resolveLinkTarget("Alert", "Notes/World", notes)).toBe("u-alert-a");
    // Qualified partial path resolves by suffix.
    expect(resolveLinkTarget("aberration/aboleth-xmm", "", notes)).toBe("u-aboleth");
  });

  it("falls back to display names", () => {
    expect(resolveLinkTarget("The Drowned Quarter", "rules", notes)).toBe("u-gate");
  });

  it("returns null for externals and missing pages", () => {
    expect(resolveLinkTarget("http://evil/x", "", notes)).toBeNull();
    expect(resolveLinkTarget("No Such Page", "", notes)).toBeNull();
    expect(resolveLinkTarget("", "", notes)).toBeNull();
  });
});
