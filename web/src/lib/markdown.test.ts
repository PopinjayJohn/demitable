import { describe, expect, it } from "vitest";
import { renderMarkdown, stripFrontmatter } from "./markdown";

describe("stripFrontmatter", () => {
  it("removes a leading frontmatter block", () => {
    expect(stripFrontmatter("---\nuid: x\n---\n# Hi")).toBe("# Hi");
  });
  it("leaves body text alone", () => {
    expect(stripFrontmatter("# Hi\n---\nrule")).toBe("# Hi\n---\nrule");
  });
});

describe("renderMarkdown", () => {
  it("renders GFM to HTML", () => {
    const html = renderMarkdown("# Title\n\n**bold** and a table:\n\n| a | b |\n|---|---|\n| 1 | 2 |\n");
    expect(html).toContain("<h1>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<table>");
  });
  it("never includes frontmatter", () => {
    const html = renderMarkdown("---\nuid: x\nvisibility: gm\n---\nBody text");
    expect(html).not.toContain("uid");
    expect(html).toContain("Body text");
  });
  it("styles secret blocks and extracts the block id", () => {
    const html = renderMarkdown("> [!secret] hidden words ^blk1\n");
    expect(html).toContain("secret-block");
    expect(html).toContain('data-block-id="blk1"');
    expect(html).not.toContain("[!secret]");
    expect(html).toContain("hidden words");
  });
  it("strips scripts (sanitised)", () => {
    const html = renderMarkdown('hello <script>alert("x")</script>');
    expect(html).not.toContain("<script>");
  });
  it("resolves wikilinks when a resolver is given", () => {
    const html = renderMarkdown("See [[Ilia Vane]] and [[Nowhere]].", {
      resolveWiki: (n) => (n === "Ilia Vane" ? "u1" : null),
    });
    expect(html).toContain('data-uid="u1"');
    expect(html).toContain("dangling");
  });
  it("resolves relative file links against the current directory", () => {
    const opts = {
      currentDir: "compendium/bestiary",
      resolveFile: (p: string) => (p.replace(/\.md$/, "") === "compendium/bestiary/aberration/aberration" ? "u-ab" : null),
    };
    const html = renderMarkdown("See [Aberration](./aberration/aberration.md) and [Missing](./nope.md).", opts);
    expect(html).toContain('data-uid="u-ab"');
    expect(html).toContain("#note:u-ab");
    expect(html).toContain("dangling");
  });
  it("resolves vault-rooted links without joining the current dir", () => {
    // Acolyte page shape: [Magic Initiate](compendium/feats/magic-initiate-xphb.md)
    // from compendium/backgrounds/. Joining would produce garbage.
    const opts = {
      currentDir: "compendium/backgrounds",
      resolveFile: (p: string) => (p.replace(/\.md$/, "") === "compendium/feats/magic-initiate-xphb" ? "u-mi" : null),
    };
    const html = renderMarkdown("Feat. [Magic Initiate](compendium/feats/magic-initiate-xphb.md).", opts);
    expect(html).toContain('data-uid="u-mi"');
    expect(html).toContain("#note:u-mi");
  });
  it("leaves external and image links alone", () => {
    const html = renderMarkdown("See [web](https://example.com/x) and ![alt](./img.png).", {
      currentDir: "Notes",
      resolveFile: () => "u1",
    });
    expect(html).toContain('href="https://example.com/x"');
    expect(html).toContain("<img");
    expect(html).not.toContain("#note:u1");
  });
  it("marks already-revealed secrets with the shared outline", () => {
    const html = renderMarkdown("> [!secret] hidden words ^blk1\n", { revealed: ["blk1"] });
    expect(html).toContain("secret--revealed");
    expect(html).toContain('data-block-id="blk1"');
    const html2 = renderMarkdown("> [!secret] hidden words ^blk1\n");
    expect(html2).not.toContain("secret--revealed");
  });
  it("adds a hover reveal button in GM view", () => {
    const html = renderMarkdown("> [!secret] hidden words ^blk1\n", { revealButtons: true });
    expect(html).toContain("secret-reveal");
    expect(html).toContain('data-reveal-block="blk1"');
    const html2 = renderMarkdown("> [!secret] hidden words ^blk1\n", { revealButtons: true, revealed: ["blk1"] });
    expect(html2).not.toContain("secret-reveal");
  });
  it("adds a hover un-reveal button on revealed secrets", () => {
    const html = renderMarkdown("> [!secret] hidden words ^blk1\n", { unrevealButtons: true, revealed: ["blk1"] });
    expect(html).toContain("secret-unreveal");
    expect(html).toContain('data-unreveal-block="blk1"');
    expect(html).toContain("Un-reveal");
    const html2 = renderMarkdown("> [!secret] hidden words ^blk1\n", { unrevealButtons: true });
    expect(html2).not.toContain("secret-unreveal");
  });
  it("strips the title line from admonition and statblock heads", () => {
    const html = renderMarkdown("```ad-tip\ntitle: Running it\nBody text\n```\n");
    expect(html).toContain("Running it");
    expect(html.match(/title: Running it/g)?.length ?? 0).toBeLessThan(2);
  });
  it("marks bare block ids", () => {
    expect(renderMarkdown("^abc123\n")).toContain("block-ref");
  });
  it("renders admonition fences with a title", () => {
    const html = renderMarkdown("```ad-tip\ntitle: Running it\nBody text\n```\n");
    expect(html).toContain("admonition");
    expect(html).toContain("Running it");
  });
});

describe("renderMarkdown dice", () => {
  it("turns backticked dice into roll buttons", () => {
    const html = renderMarkdown("Deal `2d6+3` damage.");
    expect(html).toContain('data-roll="2d6+3"');
    expect(html).toContain("dice-roll");
    expect(html).not.toContain("<code>2d6+3</code>");
  });
  it("leaves non-dice code spans alone", () => {
    for (const span of ["dataview", "yes", "2d", "cargo", "1d", "hello world", "3-dimensional"]) {
      const html = renderMarkdown(`Run \`${span}\` now.`);
      expect(html).not.toContain("data-roll");
      }
      expect(renderMarkdown("Roll a `d20` to begin.")).toContain('data-roll="d20"');
  });
  it("leaves fenced code blocks alone", () => {
    const html = renderMarkdown("```js\nroll(`2d6`)\n```\n");
    expect(html).not.toContain("data-roll");
  });
  it("turns bare dice in statblocks into roll buttons", () => {
    const html = renderMarkdown("```ad-statblock\ntitle: Guard\nHit: 5 (1d6 + 1) piercing.\n```\n");
    expect(html).toContain('data-roll="1d6 + 1"');
    expect(html).toContain("statblock");
    expect(html).toContain("statblock__body");
  });
  it("renders statblock bodies as structured markdown, not pre text", () => {
    const html = renderMarkdown("```ad-statblock\ntitle: Guard\n## Actions\n\n***Spear.*** Hit it.\n\n|STR|DEX|\n|:---:|:---:|\n|13 (+1)|12 (+1)|\n```\n");
    expect(html).toContain("<h2>");
    expect(html).toContain("<table>");
    expect(html).toContain("<em><strong>Spear.</strong></em>");
    expect(html).not.toContain("<pre>");
  });
  it("delinks inner statblock paths instead of navigating to 404s", () => {
    const html = renderMarkdown("```ad-statblock\ntitle: Guard\nGear [shield](compendium/items/shield-xphb.md).\n```\n");
    expect(html).not.toContain('href="compendium/items/shield-xphb.md"');
    expect(html).toContain("shield");
  });
  it("turns bare dice in plain prose into roll buttons", () => {
    const html = renderMarkdown("Hit: 4 (1d6 + 1) piercing damage.");
    expect(html).toContain('data-roll="1d6 + 1"');
  });
  it("leaves multiplier forms alone rather than half-rolling them", () => {
    const html = renderMarkdown("Travel `6d6 × 10` feet, or march 6d6 × 10 feet.");
    expect(html).not.toContain("data-roll");
  });
  it("marks a backticked signed modifier for per-system resolution", () => {
    const html = renderMarkdown("Roll initiative `+5`.");
    expect(html).toContain('data-mod="+5"');
    expect(html).not.toContain("data-roll");
    const html2 = renderMarkdown("Takes a `-1` penalty.");
    expect(html2).toContain('data-mod="-1"');
  });
  it("leaves a count-less d20 alone", () => {
    const html = renderMarkdown("Roll a `d20` and add your modifier.");
    expect(html).toContain('data-roll="d20"');
  });
  it("marks ability modifiers in statblock tables for per-system resolution", () => {
    const html = renderMarkdown("```ad-statblock\ntitle: Guard\n|STR|DEX|\n|:---:|:---:|\n|13 (+1)|10 (+0)|\n```\n");
    expect(html).toContain('data-mod="+1"');
    expect(html).toContain('data-mod="+0"');
    expect(html).toContain("<td");
  });
  it("marks bare signed modifiers in prose for per-system resolution", () => {
    const html = renderMarkdown("Initiative +5, or take a -2 penalty.");
    expect(html).toContain('data-mod="+5"');
    expect(html).toContain('data-mod="-2"');
    expect(html).not.toContain("data-roll");
  });
  it("renders the statblock shell as a div, not preformatted text", () => {
    const html = renderMarkdown("```ad-statblock\ntitle: Guard\nBody text.\n```\n");
    expect(html).not.toContain("<pre");
    expect(html).toContain("statblock__body");
  });
  it("keeps the roll expression through sanitisation", () => {
    const html = renderMarkdown("Take `4d6kh3`.");
    expect(html).toContain('data-roll="4d6kh3"');
    expect(html).toContain("dice-roll");
  });
});
