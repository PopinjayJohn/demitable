/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach } from "vitest";
import { render } from "../test/harness";
import VaultTree from "./VaultTree.svelte";

describe("VaultTree collapsed by default", () => {
  let r: ReturnType<typeof render> | null = null;
  afterEach(() => {
    r?.unmount();
    r = null;
  });

  const notes = [
    { uid: "u1", name: "Rogue", path: "compendium/classes/rogue-xphb.md" },
    { uid: "u2", name: "Guard", path: "compendium/bestiary/humanoid/guard-xmm.md" },
    { uid: "u3", name: "Saltmere", path: "Home.md" },
  ];

  function folders(c: HTMLElement): HTMLButtonElement[] {
    return Array.from(c.querySelectorAll("button.fold")) as HTMLButtonElement[];
  }
  function leaves(c: HTMLElement): string[] {
    return Array.from(c.querySelectorAll("button.leaf")).map((e) => e.textContent ?? "");
  }

  it("folders render collapsed: no leaf names visible", () => {
    r = render(VaultTree, { notes });
    expect(folders(r!.container).length).toBeGreaterThan(0);
    for (const f of folders(r!.container)) {
      expect(f.getAttribute("aria-expanded")).toBe("false");
    }
    expect(leaves(r!.container)).not.toContain("Rogue");
    expect(leaves(r!.container)).not.toContain("Guard");
    // root-level notes (no folder) still show
    expect(leaves(r!.container)).toContain("Saltmere");
  });

  it("clicking a folder expands it; clicking again collapses", async () => {
    r = render(VaultTree, { notes });
    const compendium = folders(r!.container).find((f) => (f.textContent ?? "").includes("compendium"));
    expect(compendium).toBeDefined();
    compendium!.click();
    await Promise.resolve();
    expect(compendium!.getAttribute("aria-expanded")).toBe("true");
    // child folder still collapsed, so Rogue stays hidden until opened
    expect(leaves(r!.container)).not.toContain("Rogue");
    const classes = folders(r!.container).find((f) => (f.textContent ?? "").includes("classes"));
    expect(classes).toBeDefined();
    classes!.click();
    await Promise.resolve();
    expect(leaves(r!.container)).toContain("Rogue");
    classes!.click();
    await Promise.resolve();
    expect(classes!.getAttribute("aria-expanded")).toBe("false");
    expect(leaves(r!.container)).not.toContain("Rogue");
  });
});
