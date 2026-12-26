// The order, precedence and fallbacks of the plan parser.

import { describe, expect, it } from "vitest";
import { parsePlan } from "../../src/formats/plan.js";

const parse = (lines: readonly string[]) => parsePlan(lines.join("\n"), "p.md", "x");
const problems = (lines: readonly string[]) => parse(lines).diagnostics.map((d) => [d.line, d.message]);
const draft = ["---", "status: draft", "---"];
const block = (id: string, ...fields: string[]) => [
  "```yaml",
  `id: ${id}`,
  "type: build",
  "footprint: { areas: [a] }",
  ...fields,
  "```",
];
const lists = ["**Acceptance criteria**", "- **AC-1.** A.", "**Tests**", "- T."];
const item = (id: string, ...fields: string[]) => [`## ${id}: Title`, ...block(id, ...fields), ...lists];
const malformed = expect.stringMatching(/^This looks like a work item/);

describe("the order of a plan's problems", () => {
  it("goes from the frontmatter to the decisions, the headings, each item, then the items together", () => {
    const text = [
      "---",
      "status: draft",
      "shared_files:",
      "  - { path: a, rule: serial }",
      "  - { path: b, rule: serial, reason: ' ' }",
      "---",
      "## X-1: First",
      "```yaml",
      "id: X-9",
      "type: feature",
      "depends_on:",
      "  - { item: X-8 }",
      "  - { item: X-2, reason: ' ' }",
      "footprint: {}",
      "```",
      "**Acceptance criteria**",
      "- **AC-1.** A.",
      "- Unnumbered.",
      "- **AC-1.** B.",
      "## X-2: Second",
      ...block("X-2", "depends_on: [{ item: X-9, reason: r }]"),
      "## X-2: Third",
      ...block("X-2", "depends_on: [{ item: X-9, reason: r }]"),
      ...lists,
      "## X-4: No block",
      "## x-5: Malformed",
      "## Decisions",
      "- **TD-1. A.** B.",
      "- **TD-1. C.** D.",
    ];
    expect(problems(text)).toEqual([
      [4, 'Shared-file rule for "a" has no reason'],
      [5, 'Shared-file rule for "b" has no reason'],
      [42, "Duplicate technical decision TD-1 (first used on line 41)"],
      [39, malformed],
      [9, "The heading says X-1 but the block says id: X-9"],
      [10, 'X-1 has unknown type "feature" (expected build or spike)'],
      [12, "X-1's dependency on X-8 has no reason"],
      [13, "X-1's dependency on X-2 has no reason"],
      [14, "X-1 has an empty footprint: list at least one area or path"],
      [18, "X-1 has an acceptance criterion without an ID (`- **AC-1.** …`)"],
      [19, "Duplicate acceptance criterion in X-1: AC-1 (first used on line 17)"],
      [7, "X-1 has no tests: add a **Tests** list"],
      [20, "X-2 has no acceptance criteria"],
      [20, "X-2 has no tests: add a **Tests** list"],
      [38, "X-4 has no `yaml` block with its id, type, dependencies and footprint"],
      [27, "Duplicate work item X-2 (first used on line 20)"],
      [12, "X-9 depends on unknown item X-8"],
      [7, "Dependency cycle: X-9 → X-2 → X-9"],
    ]);
  });

  it("reports missing criteria before the ones without an ID", () => {
    const text = [...draft, "## X-1: A", ...block("X-1"), "**Acceptance criteria**", "- A.", "**Tests**", "- T."];
    expect(problems(text)).toEqual([
      [4, "X-1 has no acceptance criteria"],
      [11, "X-1 has an acceptance criterion without an ID (`- **AC-1.** …`)"],
    ]);
  });
});

describe("a plan with invalid frontmatter", () => {
  it("has no value, but its items are still checked", () => {
    const result = parse(["---", "status: maybe", "---", "## X-1: A"]);
    expect(result.value).toBeUndefined();
    expect(result.diagnostics.map((d) => [d.line, d.message])).toEqual([
      [2, expect.stringMatching(/^Frontmatter `status`/)],
      [4, "X-1 has no `yaml` block with its id, type, dependencies and footprint"],
    ]);
  });

  it("reports a syntax error before the items' problems", () => {
    const result = parse(["---", "status: [", "---", "## X-1: A"]);
    expect(result.value).toBeUndefined();
    expect(result.diagnostics[0]).toMatchObject({ line: 2, message: expect.stringMatching(/^Invalid YAML/) });
    expect(result.diagnostics.at(-1)).toMatchObject({ line: 4, message: expect.stringMatching(/^X-1 has no `yaml`/) });
  });
});

describe("a plan's value", () => {
  it("is returned along with its problems, with trimmed reasons and the block's ID and type", () => {
    const { value } = parse([
      "---",
      "status: approved",
      "shared_files:",
      "  - { path: a, rule: serial }",
      "  - { path: b, rule: add-only, reason: ' why ' }",
      "---",
      "## X-1:  Spaced title ",
      "```yaml",
      "id: X-9",
      "type: feature",
      "depends_on: [{ item: X-8 }, { item: X-7, reason: ' because ' }]",
      "```",
    ]);
    expect(value).toEqual({
      file: "p.md",
      spec: "x",
      status: "approved",
      statusLine: 2,
      sharedFiles: [
        { path: "a", rule: "serial", reason: "" },
        { path: "b", rule: "add-only", reason: "why" },
      ],
      decisions: [],
      items: [
        {
          id: "X-9",
          title: "Spaced title",
          type: "feature",
          dependsOn: [
            { item: "X-8", reason: "", line: 11 },
            { item: "X-7", reason: "because", line: 11 },
          ],
          footprint: { areas: [], paths: [] },
          criteria: [],
          tests: [],
          line: 7,
        },
      ],
    });
  });
});

describe("an item's yaml block", () => {
  it("is the first YAML one, whatever other blocks surround it", () => {
    const text = [
      ...draft,
      "## X-1: A",
      "```json",
      "{}",
      "```",
      "~~~yml title",
      "id: X-1",
      "type: spike",
      "footprint: { paths: [p] }",
      "~~~",
      ...block("X-2"),
      ...lists,
    ];
    const { value, diagnostics } = parse(text);
    expect(diagnostics).toEqual([]);
    expect(value?.items).toMatchObject([{ id: "X-1", type: "spike", footprint: { areas: [], paths: ["p"] } }]);
  });

  it("counts as missing when it's never closed", () => {
    expect(problems([...draft, "## X-1: A", "```yaml", "id: X-1", "type: build"])).toEqual([
      [4, "X-1 has no `yaml` block with its id, type, dependencies and footprint"],
    ]);
  });

  it("is read when it's empty", () => {
    expect(problems([...draft, "## X-1: A", "```yaml", "```"])).toEqual([
      [6, expect.stringMatching(/^X-1 `id`/)],
      [6, expect.stringMatching(/^X-1 `type`/)],
    ]);
  });

  it("hides the item's other problems when it's invalid, and leaves the item out", () => {
    const text = [
      ...draft,
      "## X-1: A",
      "```yaml",
      "id: X-1",
      "type: build",
      "size: 3",
      "```",
      ...item("X-2", "depends_on: [{ item: X-1, reason: r }]"),
    ];
    const { value, diagnostics } = parse(text);
    expect(value?.items.map((i) => i.id)).toEqual(["X-2"]);
    expect(diagnostics.map((d) => [d.line, d.message])).toEqual([
      [8, "X-1 has an unknown key `size`"],
      [15, "X-2 depends on unknown item X-1"],
    ]);
  });
});

describe("an item's lists", () => {
  it("start at their label, in any case, and end at the next label", () => {
    const text = [
      ...draft,
      "## X-1: A",
      "- Before any label.",
      ...block("X-1"),
      "**TESTS**  ",
      "-  First. ",
      "  - Nested.",
      "- **AC-9.** Still a test.",
      "**acceptance criteria**",
      "- **AC-1.** A.",
      "  - Nested.",
      "```yaml",
      "- **AC-8.** In a code block.",
      "```",
      "### Subheading",
      "**Bold** text, not a label.",
      "- **AC-2. Title.** B.",
      "**Notes**",
      "- Not a criterion.",
      "- **AC-3.** Not one either.",
      "**Tests**",
      "- Second.",
    ];
    const { value, diagnostics } = parse(text);
    expect(diagnostics).toEqual([]);
    expect(value?.items[0]?.criteria).toEqual([
      { id: "AC-1", title: "", text: "A.", line: 16 },
      { id: "AC-2", title: "Title", text: "B.", line: 23 },
    ]);
    expect(value?.items[0]?.tests).toEqual(["First.", "**AC-9.** Still a test.", "Second."]);
  });

  it("don't carry over to the next item", () => {
    const text = [...draft, ...item("X-1"), "## X-2: B", "- Not a test.", ...block("X-2"), ...lists];
    const { value, diagnostics } = parse(text);
    expect(diagnostics).toEqual([]);
    expect(value?.items.map((i) => i.tests)).toEqual([["T."], ["T."]]);
  });
});

describe("technical decisions", () => {
  it("are read before the first heading and in any section but an item's", () => {
    const text = [
      ...draft,
      "- **TD-1. A.** Before.",
      "## Decisions",
      "- **TD-2. B.** Under a heading.",
      ...item("X-1"),
      "- **TD-3. C.** In an item.",
      "## x-2: Malformed",
      "- **TD-4. D.** Under a malformed heading.",
    ];
    expect(parse(text).value?.decisions.map((d) => d.id)).toEqual(["TD-1", "TD-2", "TD-4"]);
  });
});

describe("headings that look like an item's", () => {
  it("are each reported once, in the plan's order, however many signs there are", () => {
    const text = [
      ...draft,
      "## x-1: Everything",
      ...block("X-1"),
      ...block("X-1"),
      ...lists,
      "## Only criteria",
      ...lists,
      ...lists,
      "#### X-3",
    ];
    expect(problems(text)).toEqual([
      [4, malformed],
      [19, malformed],
      [28, malformed],
    ]);
  });

  it("end the item before them", () => {
    const { value } = parse([...draft, ...item("X-1"), "### X-2: B", "- Not X-1's test.", ...lists]);
    expect(value?.items).toMatchObject([{ id: "X-1", tests: ["T."] }]);
  });

  it("are reported for item data in any closed YAML block, on the `##` heading", () => {
    const text = [...draft, "## Notes", "```yaml", "replicas: 2", "```", "### Details", ...block("X-1")];
    expect(problems(text)).toEqual([[4, malformed]]);
    expect(problems([...draft, "## Notes", "```yaml", "id: X-1", "type: build"])).toEqual([]);
    expect(problems([...draft, "## Notes", "```", "id: X-1", "type: build", "```"])).toEqual([]);
  });

  it("need the ID and another field at the top level of the same block", () => {
    const text = [
      "```yaml",
      "id: web",
      "```",
      "```yaml",
      "type: build",
      "```",
      "```yaml",
      "a:",
      "  id: X-1",
      "type: b",
    ];
    expect(problems([...draft, "## Notes", ...text, "```", "```yaml", "id:", "type: build", "```"])).toEqual([]);
  });

  it("aren't reported when there's no heading at all, or inside a code block", () => {
    expect(problems([...draft, ...block("X-1"), ...lists])).toEqual([]);
    expect(problems([...draft, "```", "## x-1: A", "## X-2: B", "```"])).toEqual([]);
  });
});

describe("problems between items that share an ID", () => {
  it("point at the last one, or at line 1 when it doesn't have the dependency", () => {
    const missing = "depends_on: [{ item: X-9, reason: r }]";
    expect(problems([...draft, ...item("X-1", missing), ...item("X-1", missing)])).toEqual([
      [15, "Duplicate work item X-1 (first used on line 4)"],
      [20, "X-1 depends on unknown item X-9"],
      [20, "X-1 depends on unknown item X-9"],
    ]);
    expect(problems([...draft, ...item("X-1", missing), ...item("X-1")])).toEqual([
      [15, "Duplicate work item X-1 (first used on line 4)"],
      [1, "X-1 depends on unknown item X-9"],
    ]);
  });

  it("point at the first of two dependencies on the same unknown item", () => {
    const twice = ["depends_on:", "  - { item: X-9, reason: r }", "  - { item: X-9, reason: r }"];
    expect(problems([...draft, ...item("X-1", ...twice)])).toEqual([
      [10, "X-1 depends on unknown item X-9"],
      [10, "X-1 depends on unknown item X-9"],
    ]);
  });
});
