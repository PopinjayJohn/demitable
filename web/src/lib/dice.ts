// Per-system bare-modifier rolls. A bare "+5" means "d20+5" in D&D
// but something else (or nothing) in another system, so the mapping
// lives in the pack's dice block (`modifier: "d20{N}"`), not in the
// roller. The client resolves the template at click time and POSTs the
// expanded expression; packs without a mapping leave bare modifiers
// inert with an explanatory tooltip.
import { apiFetch } from "./auth";

const templateCache = new Map<string, string | null>();

/** Expand a pack modifier template ("d20{N}") with a signed modifier ("+5", "-2", "−2"). */
export function expandModifier(template: string, mod: string): string {
  const n = mod.replace(/−/g, "-");
  return template.split("{N}").join(n);
}

/** Which roll a modifier template is for: plain, advantage, or disadvantage. */
export type ModifierKind = "base" | "advantage" | "disadvantage";

const TEMPLATE_KEYS: Record<ModifierKind, string> = {
  base: "modifier",
  advantage: "modifierAdvantage",
  disadvantage: "modifierDisadvantage",
};

/** The pack's modifier template for a system and kind, or null when the
 * pack defines none. Cached per system and kind. */
export async function modifierTemplateFor(system: string | null, kind: ModifierKind = "base"): Promise<string | null> {
  if (!system) return null;
  const key = `${system}:${kind}`;
  if (templateCache.has(key)) return templateCache.get(key) ?? null;
  try {
    const res = await apiFetch(`/api/v1/packs/${encodeURIComponent(system)}`);
    if (!res.ok) {
      templateCache.set(key, null);
      return null;
    }
    const j = await res.json();
    const t = (j as any)?.dice?.[TEMPLATE_KEYS[kind]];
    const out = typeof t === "string" && t.includes("{N}") ? t : null;
    templateCache.set(key, out);
    return out;
  } catch {
    templateCache.set(key, null);
    return null;
  }
}

/** Double every dice count in an expression: "1d8+3" rolls twice on a crit. */
export function doubleDice(expr: string): string {
  return expr.replace(/\b(\d+)(?=[dD])/g, (m, n) => String(Number(n) * 2));
}

/** Test hook: clear the template cache. */
export function clearModifierCache() {
  templateCache.clear();
}
