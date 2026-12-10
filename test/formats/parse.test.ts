// The valid fixture project and Hum's own hum/ folder parse into what they say (M1-2 AC-1, AC-2, AC-9).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../../src/formats/config.js";
import { parsePlan } from "../../src/formats/plan.js";
import { parseSpec } from "../../src/formats/spec.js";
import { repoRoot } from "../helpers.js";

const read = (path: string) => readFileSync(join(repoRoot, path), "utf8");
const fixture = "test/fixtures/valid/hum";

describe("the valid fixture", () => {
  it("parses the spec with its IDs", () => {
    const { value, diagnostics } = parseSpec(
      read(`${fixture}/specs/shopping-list/spec.md`),
      "spec.md",
      "shopping-list",
    );
    expect(diagnostics).toEqual([]);
    expect(value).toMatchObject({ id: "shopping-list", key: "SL", status: "approved" });
    expect(value?.rules.map((r) => [r.id, r.title, r.line])).toEqual([
      ["BR-1", "Quantities add up", 16],
      ["BR-2", "The list belongs to one person", 17],
    ]);
    expect(value?.criteria.map((c) => c.id)).toEqual(["AC-1", "AC-2"]);
    expect(value?.questions.map((q) => [q.id, q.answered])).toEqual([
      ["OQ-1", true],
      ["OQ-2", false],
    ]);
  });

  it("parses the plan's shared files, decisions and items", () => {
    const { value, diagnostics } = parsePlan(
      read(`${fixture}/specs/shopping-list/plan.md`),
      "plan.md",
      "shopping-list",
    );
    expect(diagnostics).toEqual([]);
    expect(value?.sharedFiles).toEqual([
      { path: "src/i18n/en.json", rule: "add-only", reason: "Every screen adds its own strings." },
      { path: "db/migrations/", rule: "serial", reason: "Migrations run in order." },
    ]);
    expect(value?.decisions.map((d) => d.id)).toEqual(["TD-1", "TD-2"]);
    expect(value?.items.map((i) => [i.id, i.type, i.criteria.length, i.tests.length])).toEqual([
      ["SL-1", "build", 2, 2],
      ["SL-2", "build", 2, 1],
      ["SL-3", "spike", 1, 1],
    ]);
    const second = value?.items[1];
    expect(second?.title).toBe("Tick items off");
    expect(second?.dependsOn).toEqual([{ item: "SL-1", reason: "Needs the list that SL-1 creates.", line: 46 }]);
    expect(second?.footprint).toEqual({ areas: ["lists"], paths: [] });
  });

  it("parses the config", () => {
    const { value, diagnostics } = parseConfig(read(`${fixture}/config.yaml`), "config.yaml");
    expect(diagnostics).toEqual([]);
    expect(value?.controlRoom).toEqual({ adapter: "github", repository: "example-org/recipe-box" });
    expect(value?.trustedPeople).toEqual(["sam-cook"]);
    expect(value?.roles["fast-cheap"]).toEqual({ "claude-code": "haiku", codex: "gpt-5.5-mini" });
  });
});

describe("Hum's own M1 spec and plan", () => {
  const specText = read("hum/specs/m1-data-model/spec.md");
  const planText = read("hum/specs/m1-data-model/plan.md");

  it("parse without problems", () => {
    expect(parseSpec(specText, "spec.md", "m1-data-model").diagnostics).toEqual([]);
    expect(parsePlan(planText, "plan.md", "m1-data-model").diagnostics).toEqual([]);
  });

  it("find every acceptance criterion and item", () => {
    const spec = parseSpec(specText, "spec.md", "m1-data-model").value;
    expect(spec?.key).toBe("M1");
    // Counted independently of the parser: entries at the start of a line.
    expect(spec?.criteria.length).toBe(specText.match(/^- \*\*AC-\d+\./gm)?.length);

    const plan = parsePlan(planText, "plan.md", "m1-data-model").value;
    expect(plan?.items.map((i) => i.id)).toEqual(["M1-1", "M1-2", "M1-3", "M1-4"]);
    const sections = planText.split(/^## M1-\d+: /m).slice(1);
    for (const [index, item] of (plan?.items ?? []).entries()) {
      const expected = sections[index]?.match(/^- \*\*AC-\d+\./gm)?.length;
      expect(item.criteria.length, item.id).toBe(expected);
      expect(item.criteria.map((c) => c.id)).toEqual(item.criteria.map((_, n) => `AC-${n + 1}`));
      expect(item.tests.length, item.id).toBeGreaterThan(0);
    }
  });
});

describe("parsing edge cases", () => {
  it("needs frontmatter", () => {
    expect(parseSpec("# No frontmatter\n", "s.md", "x").diagnostics[0]?.message).toMatch(/starts with frontmatter/);
    expect(parsePlan("# No frontmatter\n", "p.md", "x").diagnostics[0]?.message).toMatch(/starts with frontmatter/);
  });

  it("reports YAML syntax errors on their line", () => {
    const { diagnostics } = parseSpec("---\nkey: [\n---\n- **AC-1.** A.\n", "s.md", "x");
    expect(diagnostics[0]).toMatchObject({ line: 2, message: expect.stringMatching(/^Invalid YAML/) });
  });

  it("reports a missing frontmatter field on the frontmatter", () => {
    const { diagnostics } = parseSpec("---\nkey: X\ntitle: T\n---\n- **AC-1.** A.\n", "s.md", "x");
    expect(diagnostics).toEqual([{ file: "s.md", line: 2, message: expect.stringMatching(/^Frontmatter `status`/) }]);
  });

  it("refuses fields that repeat the folder's name", () => {
    const spec = parseSpec("---\nid: x\nkey: X\ntitle: T\nstatus: draft\n---\n- **AC-1.** A.\n", "s.md", "x");
    expect(spec.diagnostics).toEqual([{ file: "s.md", line: 2, message: "Frontmatter has an unknown key `id`" }]);
    const plan = parsePlan("---\nspec: x\nstatus: draft\n---\n", "p.md", "x");
    expect(plan.diagnostics).toEqual([{ file: "p.md", line: 2, message: "Frontmatter has an unknown key `spec`" }]);
  });

  it("ignores IDs inside code blocks", () => {
    const text = "---\nkey: X\ntitle: T\nstatus: draft\n---\n- **AC-1.** A.\n```\n- **AC-1.** Example.\n```\n";
    expect(parseSpec(text, "s.md", "x").diagnostics).toEqual([]);
  });

  it("needs a spec to have acceptance criteria", () => {
    const { diagnostics } = parseSpec("---\nkey: X\ntitle: T\nstatus: draft\n---\n# T\n", "s.md", "x");
    expect(diagnostics).toEqual([{ file: "s.md", line: 6, message: expect.stringMatching(/at least one acceptance/) }]);
  });

  it("reports an item without a yaml block, and a heading that disagrees with its block", () => {
    const text = [
      "---",
      "status: draft",
      "---",
      "## X-1: No block",
      "",
      "## X-2: Wrong id",
      "```yaml",
      "id: X-3",
      "type: build",
      "footprint: { areas: [a] }",
      "```",
      "**Acceptance criteria**",
      "- **AC-1.** A.",
      "- Unnumbered.",
      "**Tests**",
      "- T.",
    ].join("\n");
    expect(parsePlan(text, "p.md", "x").diagnostics.map((d) => [d.line, d.message])).toEqual([
      [4, "X-1 has no `yaml` block with its id, type, dependencies and footprint"],
      [8, "The heading says X-2 but the block says id: X-3"],
      [14, "X-2 has an acceptance criterion without an ID (`- **AC-1.** …`)"],
    ]);
  });

  it.each([
    ["a lowercase ID", "## x-2: Second"],
    ["a missing colon", "## X-2 Second"],
    ["the wrong heading level", "### X-2: Second"],
    ["no ID at all, but an item's yaml block", "## Second item"],
  ])("reports a work-item heading with %s instead of skipping the item", (_, heading) => {
    const item = (head: string, id: string) =>
      `${head}\n\`\`\`yaml\nid: ${id}\ntype: build\nfootprint: { areas: [a] }\n\`\`\`\n**Acceptance criteria**\n- **AC-1.** A.\n**Tests**\n- T.\n`;
    const text = `---\nstatus: draft\n---\n${item("## X-1: First", "X-1")}${item(heading, "X-2")}`;
    expect(parsePlan(text, "p.md", "x").diagnostics).toEqual([
      { file: "p.md", line: 14, message: expect.stringMatching(/^This looks like a work item/) },
    ]);
  });

  it("reports acceptance criteria under a heading that isn't an item's", () => {
    const text = "---\nstatus: draft\n---\n## Next steps\n**Acceptance criteria**\n- **AC-1.** A.\n";
    expect(parsePlan(text, "p.md", "x").diagnostics.map((d) => d.line)).toEqual([4]);
  });

  it("leaves ordinary sections alone, including YAML examples", () => {
    const text = [
      "---",
      "status: draft",
      "---",
      "## Technical decisions",
      "- **TD-1. Two replicas.** Deployed like this:",
      "```yaml",
      "replicas: 2",
      "id: web",
      "```",
      "## Rollout",
      "Ship SL-1 first.",
      "### Notes on X-1",
      "```json",
      "{}",
      "```",
    ].join("\n");
    expect(parsePlan(text, "p.md", "x").diagnostics).toEqual([]);
  });

  it("reports an item without tests", () => {
    const text =
      "---\nstatus: draft\n---\n## X-1: A\n```yaml\nid: X-1\ntype: build\nfootprint: { paths: [a] }\n```\n**Acceptance criteria**\n- **AC-1.** A.\n";
    expect(parsePlan(text, "p.md", "x").diagnostics).toEqual([
      { file: "p.md", line: 4, message: "X-1 has no tests: add a **Tests** list" },
    ]);
  });
});
