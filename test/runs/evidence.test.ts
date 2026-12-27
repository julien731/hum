import { describe, expect, it } from "vitest";
import type { QaPass, RunItem, RunStep } from "../../src/model/records.js";
import { NOT_INDEPENDENT, type PostedReview } from "../../src/review/comment.js";
import { disclosure, reviewSection } from "../../src/runs/evidence.js";

const AT = "2026-03-02T09:00:00.000Z";
const COMMIT = "3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c";

const step = (name: string, role: RunStep["role"], tool?: RunStep["tool"], model?: string): RunStep => ({
  step: name,
  role,
  startedAt: AT,
  ...(tool === undefined ? {} : { tool }),
  ...(model === undefined ? {} : { model }),
});

const item = (...steps: RunStep[]): RunItem => ({
  item: "SL-2",
  localFixRounds: 0,
  ciFixRounds: 0,
  reviewCycles: 0,
  reviews: [],
  qaPasses: [],
  steps,
  blocks: [],
});

describe("the AI disclosure of an item's evidence", () => {
  it("names who built the item, who reviewed it and who ran its QA pass, each with its role", () => {
    const run = item(
      step("build", "strong-reasoning", "claude-code", "opus"),
      step("review", "different-family", "codex", "gpt-5.5"),
      step("qa", "strong-reasoning", "claude-code", "opus"),
    );

    expect(disclosure(run)).toBe(
      "Built by Claude Code with opus (strong-reasoning role). Reviewed by Codex CLI with gpt-5.5 (different-family role). QA pass by Claude Code with opus (strong-reasoning role).",
    );
  });

  it("says nothing of a review or a QA pass that hasn't run", () => {
    expect(disclosure(item(step("build", "strong-reasoning", "opencode", "ollama/qwen3-coder:30b")))).toBe(
      "Built by OpenCode with ollama/qwen3-coder:30b (strong-reasoning role).",
    );
  });

  it("names the last review and the last QA pass, whatever ran before them", () => {
    const run = item(
      step("build", "strong-reasoning", "claude-code", "opus"),
      step("review", "different-family", "codex", "gpt-5.5"),
      step("qa", "strong-reasoning", "claude-code", "opus"),
      step("build", "strong-reasoning", "claude-code", "opus"),
      step("review", "strong-reasoning", "claude-code", "opus"),
      step("qa", "strong-reasoning", "claude-code"),
    );

    expect(disclosure(run)).toBe(
      "Built by Claude Code with opus (strong-reasoning role). Reviewed by Claude Code with opus (strong-reasoning role). QA pass by Claude Code with a model it didn't report (strong-reasoning role).",
    );
  });

  it("shows by its role a review that wasn't independent", () => {
    const run = item(
      step("build", "strong-reasoning", "codex", "gpt-5.5"),
      step("review", "strong-reasoning", "codex", "gpt-5.5"),
    );

    expect(disclosure(run)).toBe(
      "Built by Codex CLI with gpt-5.5 (strong-reasoning role). Reviewed by Codex CLI with gpt-5.5 (strong-reasoning role).",
    );
  });

  it("names each pairing that built the item once, in order, and leaves out a step with no tool", () => {
    const run = item(
      step("build", "strong-reasoning", "claude-code", "opus"),
      step("build", "strong-reasoning", "claude-code", "opus"),
      step("build", "strong-reasoning"),
      step("build", "strong-reasoning", "codex"),
      step("review", "different-family"),
    );

    expect(disclosure(run)).toBe(
      "Built by Claude Code with opus, then Codex CLI with a model it didn't report (strong-reasoning role).",
    );
  });

  it("says so when no session reported its tool", () => {
    expect(disclosure(item(step("build", "strong-reasoning")))).toBe(
      "Built in a session that didn't report its agent tool.",
    );
    expect(disclosure(item())).toBe("Built in a session that didn't report its agent tool.");
  });
});

describe("the Review section of an item's evidence", () => {
  const review: PostedReview = {
    item: "SL-2",
    cycle: 2,
    commit: COMMIT,
    depth: "light",
    independent: true,
    changedLines: 86,
    result: "passes",
    verdicts: [
      { criterion: "AC-1", verdict: "passes", evidence: "`src/lists/tick.ts:12` saves the tick." },
      { criterion: "AC-2", verdict: "passes", evidence: "`src/lists/clear.ts:8` deletes ticked items only." },
    ],
    findings: [],
    rulings: [],
  };
  const qa: QaPass = {
    commit: COMMIT,
    at: AT,
    role: "strong-reasoning",
    tool: "claude-code",
    model: "opus",
    result: "passes",
    verdicts: [
      { criterion: "AC-1", verdict: "passes", evidence: "Ticked an item." },
      { criterion: "AC-2", verdict: "cant-tell", evidence: "The end-to-end test needs a browser." },
    ],
  };

  it("names the commit and sets what the review and the QA pass said of each criterion side by side", () => {
    expect(reviewSection(review, qa)).toBe(
      [
        `**Commit:** ${COMMIT}`,
        "",
        "The final review passed in cycle 2, as a light review of 86 changed lines. The QA pass passed.",
        "",
        "| Criterion | Review | QA pass |",
        "|---|---|---|",
        "| AC-1 | passes | passes |",
        "| AC-2 | passes | can't tell |",
      ].join("\n"),
    );
  });

  it("has the review's column alone when the project runs no QA pass", () => {
    expect(reviewSection({ ...review, cycle: 1, depth: "full", changedLines: 1 }, undefined)).toBe(
      [
        `**Commit:** ${COMMIT}`,
        "",
        "The final review passed in cycle 1, as a full review of 1 changed line. The project runs no QA pass.",
        "",
        "| Criterion | Review |",
        "|---|---|",
        "| AC-1 | passes |",
        "| AC-2 | passes |",
      ].join("\n"),
    );
  });

  it("says so when the review wasn't independent", () => {
    expect(reviewSection({ ...review, independent: false }, qa)).toContain(
      `The QA pass passed.\n\n${NOT_INDEPENDENT}\n\n| Criterion | Review | QA pass |`,
    );
    expect(reviewSection(review, qa)).not.toContain("not independent");
  });

  it("lists the minor findings, which a passing review may leave open", () => {
    const withMinor: PostedReview = {
      ...review,
      findings: [
        { id: "F1", file: "src/lists/clear.ts", line: 12, severity: "minor", why: "The comment repeats the query." },
        { id: "F2", file: "src/lists/tick.ts", line: 3, severity: "major", why: "Contested, and left." },
      ],
    };

    expect(reviewSection(withMinor, qa).split("\n").slice(-5)).toEqual([
      "| AC-2 | passes | can't tell |",
      "",
      "Minor findings, which don't fail the review:",
      "",
      "- F1 (minor) `src/lists/clear.ts:12`: The comment repeats the query.",
    ]);
  });

  it("leaves a criterion's QA cell empty when the pass said nothing of it", () => {
    const partial: QaPass = { ...qa, verdicts: [{ criterion: "AC-1", verdict: "fails" }] };

    expect(reviewSection(review, partial).split("\n").slice(-2)).toEqual([
      "| AC-1 | passes | fails |",
      "| AC-2 | passes | |",
    ]);
  });
});
