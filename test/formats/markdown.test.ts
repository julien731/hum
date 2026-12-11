import { describe, expect, it } from "vitest";
import { parseEvidence } from "../../src/formats/evidence.js";
import { scanFences } from "../../src/formats/markdown.js";
import { parsePlan } from "../../src/formats/plan.js";

const inFence = (text: string) => scanFences(text.split("\n")).map((line) => (line.inFence ? 1 : 0));

describe("fenced code blocks", () => {
  it("closes only on a fence of the same character, at least as long", () => {
    expect(inFence("````\n```\n~~~~\n````\nout")).toEqual([1, 1, 1, 1, 0]);
    expect(inFence("~~~\n```\n~~~~~\nout")).toEqual([1, 1, 1, 0]);
    expect(inFence("```\n```` \nout")).toEqual([1, 1, 0]);
  });

  it("doesn't close on a fence followed by text, or one indented four spaces", () => {
    expect(inFence("```\n``` x\n    ```\n```\nout")).toEqual([1, 1, 1, 1, 0]);
  });

  it("doesn't open on backticks followed by more backticks in the info string", () => {
    expect(inFence("``` a`b\nout")).toEqual([0, 0]);
  });

  it("reads a plan's items after a long fence", () => {
    const text = [
      "---",
      "status: draft",
      "---",
      "## X-1: Example",
      "~~~~yaml",
      "id: X-1",
      "type: build",
      "footprint: { areas: [a] }",
      "~~~~",
      "````markdown",
      "```",
      "## X-9: Not an item",
      "```",
      "````",
      "**Acceptance criteria**",
      "- **AC-1.** A.",
      "**Tests**",
      "- T.",
      "## X-2: After the block",
      "```yaml",
      "id: X-2",
      "type: build",
      "footprint: { areas: [a] }",
      "```",
      "**Acceptance criteria**",
      "- **AC-1.** B.",
      "**Tests**",
      "- T.",
    ].join("\n");
    const { value, diagnostics } = parsePlan(text, "p.md", "x");
    expect(diagnostics).toEqual([]);
    expect(value?.items.map((item) => [item.id, item.criteria.length])).toEqual([
      ["X-1", 1],
      ["X-2", 1],
    ]);
  });

  it("keeps evidence headings inside a long fence as text", () => {
    const text = [
      "<!-- hum:evidence item=X-1 -->",
      "## Intent",
      "I.",
      "## Proof",
      "````",
      "```",
      "## Risk",
      "```",
      "````",
      "## Risk",
      "**Level:** low",
      "## Where to look",
      "W.",
    ].join("\n");
    const parsed = parseEvidence(text);
    expect(parsed.ok && parsed.evidence.proof).toBe("````\n```\n## Risk\n```\n````");
    expect(parsed.ok && parsed.evidence.risk.level).toBe("low");
  });
});
