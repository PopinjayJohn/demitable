/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render } from "../test/harness";
import { appState } from "../lib/appstate.svelte";
import CharacterCard from "./CharacterCard.svelte";

vi.mock("../lib/api", () => ({
  rollDice: vi.fn(async (input: any) => {
    if (input.expression === "d20+5") return { expression: "d20+5", result: { total: 17, faces: [{ value: 12, kept: true }] } };
    if (input.expression === "2d20kh1+5") return { expression: "2d20kh1+5", result: { total: 24, faces: [{ value: 19, kept: true }, { value: 3, kept: false }] } };
    if (input.expression === "d20+5-crit") return { expression: "x", result: { total: 20, faces: [{ value: 20, kept: true }] } };
    if (input.expression === "1d8+3") return { expression: "1d8+3", result: { total: 9, faces: [{ value: 6, kept: true }] } };
    if (input.expression === "2d8+3") return { expression: "2d8+3", result: { total: 12, faces: [] } };
    return { expression: input.expression, result: { total: 0, faces: [] } };
  }),
}));
vi.mock("../lib/dice", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../lib/dice")>();
  return {
    ...mod,
    modifierTemplateFor: vi.fn(async (system: string | null, kind = "base") => {
      if (system !== "dnd5e") return null;
      if (kind === "advantage") return "2d20kh1{N}";
      if (kind === "disadvantage") return "2d20kl1{N}";
      return "d20{N}";
    }),
  };
});

import { rollDice } from "../lib/api";

const ILVA = {
  name: "Ilva Sarn",
  computed: {},
  data: {
    species: "Human",
    attacks: [
      { name: "Rapier", bonus: "+5", damage: "1d8+3" },
      { name: "Shortbow", bonus: "+5", damage: "1d6+3" },
    ],
  },
  system: "dnd5e",
};

describe("CharacterCard attacks", () => {
  let r: ReturnType<typeof render> | null = null;
  afterEach(() => {
    r?.unmount();
    r = null;
    appState.diceLog = [];
    appState.rollStatus = "";
    vi.clearAllMocks();
  });

  async function renderCard(props: any = ILVA) {
    r = render(CharacterCard, props);
    await new Promise((res) => setTimeout(res, 20));
  }

  function attackButtons(): HTMLButtonElement[] {
    return Array.from(r!.container.querySelectorAll(".attack__head button")) as HTMLButtonElement[];
  }

  it("renders one Roll/Adv/Dis set per attack", async () => {
    await renderCard();
    const labels = attackButtons().map((b) => b.textContent);
    expect(labels.filter((t) => t === "Rapier")).toHaveLength(1);
    expect(labels.filter((t) => t === "Adv")).toHaveLength(2);
    expect(labels.filter((t) => t === "Dis")).toHaveLength(2);
    // attacks do not leak into the generic rows
    expect(r!.container.textContent).not.toMatch(/1d8\+3.*1d8\+3/);
  });

  it("rolls hit then damage to the shared log on Roll", async () => {
    await renderCard();
    attackButtons().find((b) => b.textContent === "Rapier")!.click();
    await new Promise((res) => setTimeout(res, 20));
    expect(rollDice).toHaveBeenCalledWith({ expression: "d20+5", shared: true });
    expect(rollDice).toHaveBeenCalledWith({ expression: "1d8+3", shared: true });
    expect(appState.diceLog.length).toBe(2);
    expect(appState.rollStatus).toContain("Rapier 17");
  });

  it("rolls advantage through the pack template", async () => {
    await renderCard();
    attackButtons().filter((b) => b.textContent === "Adv")[0].click();
    await new Promise((res) => setTimeout(res, 20));
    expect(rollDice).toHaveBeenCalledWith({ expression: "2d20kh1+5", shared: true });
  });

  it("doubles damage dice on a natural 20", async () => {
    (rollDice as any).mockResolvedValueOnce({ expression: "d20+5", result: { total: 25, faces: [{ value: 20, kept: true }] } }).mockResolvedValueOnce({ expression: "2d8+3", result: { total: 12, faces: [] } });
    await renderCard();
    attackButtons().find((b) => b.textContent === "Rapier")!.click();
    await new Promise((res) => setTimeout(res, 50));
    expect(rollDice).toHaveBeenCalledWith({ expression: "2d8+3", shared: true });
    expect(appState.rollStatus).toContain("crit!");
  });

  it("renders no buttons when the system defines no mapping", async () => {
    await renderCard({ ...ILVA, system: "example" });
    expect(r!.container.querySelectorAll(".attack__head button")).toHaveLength(0);
    expect(r!.container.textContent).toContain("Rapier");
    expect(rollDice).not.toHaveBeenCalled();
  });

  it("renders malformed attacks as plain text, never dropping them", async () => {
    await renderCard({
      ...ILVA,
      data: { ...ILVA.data, attacks: [{ name: "Rapier", bonus: "+5", damage: "1d8+3" }, "not-an-object", 42] },
    });
    expect(r!.container.textContent).toContain("not-an-object");
    expect(r!.container.textContent).toContain("42");
    expect(attackButtons().filter((b) => b.textContent === "Rapier")).toHaveLength(1);
  });
});
