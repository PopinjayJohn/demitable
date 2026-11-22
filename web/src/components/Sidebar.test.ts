/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach } from "vitest";
import { render } from "../test/harness";
import { appState } from "../lib/appstate.svelte";
import { vaultStore } from "../lib/vaultstore.svelte";
import Sidebar from "./Sidebar.svelte";

describe("Sidebar attention cap", () => {
  let r: ReturnType<typeof render> | null = null;
  afterEach(() => {
    r?.unmount();
    r = null;
    vaultStore.notes = [];
    vaultStore.attention = [];
    vaultStore.counts = { party: 0, gm: 0, owner: 0, private: 0, total: 0 };
  });

  function attentionRows(c: HTMLElement): string[] {
    const section = Array.from(c.querySelectorAll(".side-block")).find((b) =>
      (b.textContent ?? "").includes("Needs attention"),
    );
    if (!section) return [];
    return Array.from(section.querySelectorAll("ul.side-list button.side-item")).map(
      (e) => e.textContent ?? "",
    );
  }

  it("caps a flooded attention list with a show-all toggle", async () => {
    vaultStore.attention = Array.from({ length: 20 }, (_, i) => ({
      uid: `a${i}`,
      name: `Attention ${i}`,
    })) as any;
    r = render(Sidebar);
    let rows = attentionRows(r!.container);
    expect(rows).toHaveLength(15);
    const toggle = Array.from(
      r!.container.querySelectorAll("button"),
    ).find((b) => (b.textContent ?? "").includes("Show all 20"));
    expect(toggle).toBeDefined();
    (toggle as HTMLButtonElement).click();
    await Promise.resolve();
    rows = attentionRows(r!.container);
    expect(rows).toHaveLength(20);
  });

  it("shows every row when under the cap, with no toggle", () => {
    vaultStore.attention = [{ uid: "w", name: "Wren Lock" }] as any;
    r = render(Sidebar);
    expect(attentionRows(r!.container)).toHaveLength(1);
    const toggle = Array.from(r!.container.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes("Show all"),
    );
    expect(toggle).toBeUndefined();
  });

  it("sidebar view switches record the editor origin for Back", () => {
    appState.wikiView = "home";
    appState.previousWikiView = null;
    r = render(Sidebar);
    const editor = Array.from(r!.container.querySelectorAll("button.side-item")).find(
      (b) => (b.textContent ?? "").trim() === "Editor",
    ) as HTMLButtonElement;
    expect(editor).toBeDefined();
    editor.click();
    expect(appState.wikiView).toBe("editor");
    expect(appState.previousWikiView).toBe("home");
  });
});
