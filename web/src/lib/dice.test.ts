import { describe, expect, it, vi, afterEach } from "vitest";
import { clearModifierCache, expandModifier, doubleDice, modifierTemplateFor } from "./dice";
import { apiFetch } from "./auth";

vi.mock("./auth", () => ({
  authHeaders: vi.fn(() => ({})),
  apiFetch: vi.fn(),
}));

describe("modifier rolls", () => {
  afterEach(() => {
    clearModifierCache();
    vi.clearAllMocks();
  });

  it("expands the template with the signed number", () => {
    expect(expandModifier("d20{N}", "+5")).toBe("d20+5");
    expect(expandModifier("d20{N}", "-2")).toBe("d20-2");
    expect(expandModifier("d20{N}", "−2")).toBe("d20-2");
    expect(expandModifier("2d6{N}kh1", "+3")).toBe("2d6+3kh1");
  });

  it("returns the pack template, cached per system", async () => {
    (apiFetch as any).mockResolvedValue({
      ok: true,
      json: async () => ({ dice: { modifier: "d20{N}" } }),
    });
    expect(await modifierTemplateFor("dnd5e")).toBe("d20{N}");
    expect(await modifierTemplateFor("dnd5e")).toBe("d20{N}");
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch).toHaveBeenCalledWith("/api/v1/packs/dnd5e");
  });

  it("is null without a system, without a mapping, or on fetch failure", async () => {
    expect(await modifierTemplateFor(null)).toBeNull();
    (apiFetch as any).mockResolvedValue({ ok: true, json: async () => ({ dice: {} }) });
    expect(await modifierTemplateFor("example")).toBeNull();
    (apiFetch as any).mockRejectedValue(new Error("down"));
    expect(await modifierTemplateFor("dnd5e")).toBeNull();
    expect(await modifierTemplateFor("dnd5e")).toBeNull();
    expect(apiFetch).toHaveBeenCalledTimes(2);
  });

  it("resolves advantage and disadvantage templates per system", async () => {
    (apiFetch as any).mockResolvedValue({
      ok: true,
      json: async () => ({ dice: { modifier: "d20{N}", modifierAdvantage: "2d20kh1{N}", modifierDisadvantage: "2d20kl1{N}" } }),
    });
    expect(await modifierTemplateFor("dnd5e", "advantage")).toBe("2d20kh1{N}");
    expect(await modifierTemplateFor("dnd5e", "disadvantage")).toBe("2d20kl1{N}");
    expect(await modifierTemplateFor("dnd5e")).toBe("d20{N}");
  });

  it("doubles every dice count for crits", () => {
    expect(doubleDice("1d8+3")).toBe("2d8+3");
    expect(doubleDice("2d6")).toBe("4d6");
    expect(doubleDice("+5")).toBe("+5");
  });
});
