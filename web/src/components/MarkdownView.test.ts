/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render } from "../test/harness";
import { appState } from "../lib/appstate.svelte";
import MarkdownView from "./MarkdownView.svelte";

vi.mock("../lib/api", () => ({
  fetchNote: vi.fn(async () => ({ content: "" })),
  rollDice: vi.fn(async (input: any) => ({
    expression: input.expression,
    result: { total: 9 },
  })),
}));

vi.mock("../lib/dice", () => ({
  expandModifier: (t: string, m: string) => t.replaceAll("{N}", m.replace("−", "-")),
  modifierTemplateFor: vi.fn(async (system: string | null) => (system === "dnd5e" ? "d20{N}" : null)),
}));

import { rollDice } from "../lib/api";
import { modifierTemplateFor } from "../lib/dice";
import { vaultStore } from "../lib/vaultstore.svelte";

describe("MarkdownView dice", () => {
  let r: ReturnType<typeof render> | null = null;
  afterEach(() => {
    r?.unmount();
    r = null;
    appState.diceLog = [];
    appState.rollStatus = "";
    vaultStore.notes = [];
    vi.clearAllMocks();
  });

  it("posts the expression to the shared log on click and shows the total", async () => {
    r = render(MarkdownView, { source: "Deal `2d6+3` damage." });
    const btn = r!.container.querySelector(
      "button.dice-roll",
    ) as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    expect(btn!.getAttribute("data-roll")).toBe("2d6+3");
    btn!.click();
    await Promise.resolve();
    await new Promise((res) => setTimeout(res, 0));
    expect(rollDice).toHaveBeenCalledWith({ expression: "2d6+3", shared: true });
    expect(btn!.textContent).toBe("2d6+3 = 9");
    expect(appState.diceLog.length).toBe(1);
    expect(appState.rollStatus).toBe("2d6+3 = 9");
  });

  it("leaves non-dice code spans unclickable", () => {
    r = render(MarkdownView, { source: "Run `dataview` now." });
    expect(r!.container.querySelector("button.dice-roll")).toBeNull();
  });

  it("resolves a backticked modifier through the note's system pack", async () => {
    vaultStore.notes = [{ uid: "u9", name: "N", system: "dnd5e" }] as any;
    r = render(MarkdownView, { source: "Initiative `+5`.", noteUid: "u9" });
    const btn = r!.container.querySelector("button.dice-roll") as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    expect(btn!.getAttribute("data-mod")).toBe("+5");
    btn!.click();
    await new Promise((res) => setTimeout(res, 0));
    expect(modifierTemplateFor).toHaveBeenCalledWith("dnd5e");
    expect(rollDice).toHaveBeenCalledWith({ expression: "d20+5", shared: true });
    expect(btn!.textContent).toBe("+5 = 9");
  });

  it("leaves the modifier inert when the system defines no mapping", async () => {
    vaultStore.notes = [{ uid: "u8", name: "N", system: "example" }] as any;
    r = render(MarkdownView, { source: "Initiative `+5`.", noteUid: "u8" });
    const btn = r!.container.querySelector("button.dice-roll") as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    btn!.click();
    await new Promise((res) => setTimeout(res, 0));
    expect(rollDice).not.toHaveBeenCalled();
    expect(btn!.textContent).toBe("+5");
    expect(btn!.title).toContain("example");
  });
});
