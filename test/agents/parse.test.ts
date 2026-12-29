import { describe, expect, it } from "vitest";
import { parseRun, reportedSoFar } from "../../src/agents/parse.js";
import { CLAUDE_CODE, CODEX, OPENCODE } from "./outputs.js";

describe("Claude Code's output", () => {
  it("gives the answer, the tokens and the cost of a run that passed", () => {
    expect(parseRun("claude-code", 0, CLAUDE_CODE.passed)).toEqual({
      outcome: "completed",
      text: "The word is hum.",
      tokens: { input: 8, output: 458, cacheRead: 20768, cacheWrite: 499 },
      costUsd: 0.00053728,
    });
  });

  it("takes a failed call to the model for a failure, though it says success", () => {
    expect(parseRun("claude-code", 1, CLAUDE_CODE.noSuchModel)).toEqual({
      outcome: "failed",
      error: "There's an issue with the selected model (no-such-model-xyz).",
      costUsd: 0,
    });
    expect(parseRun("claude-code", 0, CLAUDE_CODE.noSuchModel)).toMatchObject({ outcome: "failed" });
  });

  it("says why a run with no answer failed, and what it had cost", () => {
    expect(parseRun("claude-code", 1, CLAUDE_CODE.overBudget)).toEqual({
      outcome: "failed",
      error: "Reached maximum budget ($0.0001)",
      costUsd: 0.00072483,
    });
    const bare = JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true });
    expect(parseRun("claude-code", 1, bare)).toEqual({
      outcome: "failed",
      error: "It ended with error_during_execution.",
    });
  });

  it("never takes the answer of a run that exited with an error for a result", () => {
    expect(parseRun("claude-code", 2, CLAUDE_CODE.passed, "warning: something\nError: it broke\n")).toEqual({
      outcome: "failed",
      error: "`claude` ended with exit code 2:\nwarning: something\nError: it broke",
      tokens: { input: 8, output: 458, cacheRead: 20768, cacheWrite: 499 },
      costUsd: 0.00053728,
    });
  });

  it("reads the result line a stream of events ends with", () => {
    const stream = `${JSON.stringify({ type: "system", subtype: "init" })}\n${CLAUDE_CODE.passed}`;

    expect(parseRun("claude-code", 0, stream)).toMatchObject({ outcome: "completed", text: "The word is hum." });
    expect(parseRun("claude-code", 0, JSON.stringify(JSON.parse(CLAUDE_CODE.passed), null, 2))).toMatchObject({
      outcome: "completed",
      text: "The word is hum.",
    });
  });

  it("fails a run whose output can't be read, whatever it is", () => {
    for (const output of ["", "Segmentation fault", "[1, 2]", '{"type":"system"}', '{"type":"result"}']) {
      expect(parseRun("claude-code", 0, output)).toEqual({
        outcome: "failed",
        error: "`claude` ended without an answer Hum can read.",
      });
    }
  });

  it("leaves out tokens it can't count and a cost that isn't one", () => {
    const odd = JSON.stringify({
      type: "result",
      is_error: false,
      result: "Done.",
      total_cost_usd: "free",
      usage: { input_tokens: 8, output_tokens: -1 },
    });

    expect(parseRun("claude-code", 0, odd)).toEqual({ outcome: "completed", text: "Done." });
  });

  it("says how a run ended when nothing else does", () => {
    expect(parseRun("claude-code", null, "")).toEqual({
      outcome: "failed",
      error: "`claude` was stopped by a signal and didn't say why.",
    });
    const noisy = Array.from({ length: 30 }, (_, n) => `line ${n + 1}`).join("\n");
    const failed = parseRun("claude-code", 1, "", noisy);
    expect(failed).toMatchObject({ outcome: "failed" });
    expect(failed.outcome === "failed" && failed.error.split("\n")).toEqual([
      "`claude` ended with exit code 1:",
      ...Array.from({ length: 10 }, (_, n) => `line ${n + 21}`),
    ]);
  });
});

describe("Codex CLI's output", () => {
  it("gives the last message as the answer, the tokens, and no cost: it reports none", () => {
    const parsed = parseRun("codex", 0, CODEX.passed);

    expect(parsed).toEqual({
      outcome: "completed",
      text: "The word is hum.",
      tokens: { input: 38790, output: 139, reasoning: 0, cacheRead: 25744, cacheWrite: 0 },
    });
    expect("costUsd" in parsed).toBe(false);
  });

  it("skips the lines that aren't events", () => {
    const noticed = `Reading additional input from stdin...\n${CODEX.passed}`;

    expect(parseRun("codex", 0, noticed)).toMatchObject({ outcome: "completed", text: "The word is hum." });
  });

  it("fails a turn that failed, with the tool's own words", () => {
    expect(parseRun("codex", 1, CODEX.noSuchModel)).toEqual({
      outcome: "failed",
      error: "The 'no-such-model-xyz' model is not supported.",
    });
  });

  it("fails a turn that failed after it had answered, and keeps what it used", () => {
    const failedLate = `${CODEX.passed}${JSON.stringify({ type: "turn.failed", error: {} })}\n`;

    expect(parseRun("codex", 0, failedLate)).toEqual({
      outcome: "failed",
      error: "The turn failed.",
      tokens: { input: 38790, output: 139, reasoning: 0, cacheRead: 25744, cacheWrite: 0 },
    });
  });

  it("adds up the turns of a run that took several", () => {
    const usage = { input_tokens: 10, output_tokens: 2, cached_input_tokens: 4 };
    const two = [
      { type: "turn.completed", usage },
      { type: "item.completed", item: { type: "agent_message", text: "Done." } },
      { type: "turn.completed", usage: { input_tokens: 5, output_tokens: 1, reasoning_output_tokens: 3 } },
      { type: "turn.completed" },
    ]
      .map((event) => JSON.stringify(event))
      .join("\n");

    expect(parseRun("codex", 0, two)).toEqual({
      outcome: "completed",
      text: "Done.",
      tokens: { input: 15, output: 3, reasoning: 3, cacheRead: 4 },
    });
  });

  it("has nothing to report of a run that was stopped: its totals come at the end", () => {
    expect(reportedSoFar("codex", CODEX.stopped)).toEqual({});
    expect(parseRun("codex", 1, CODEX.stopped)).toEqual({
      outcome: "failed",
      error: "`codex` ended with exit code 1 and didn't say why.",
    });
  });
});

describe("OpenCode's output", () => {
  it("gives the answer and a cost of zero on a free model", () => {
    expect(parseRun("opencode", 0, OPENCODE.free)).toEqual({
      outcome: "completed",
      text: "The word is hum.",
      tokens: { input: 255, output: 57, reasoning: 0, cacheRead: 11520, cacheWrite: 0 },
      costUsd: 0,
    });
  });

  it("adds up the steps, and answers with the text of the last one", () => {
    const parsed = parseRun("opencode", 0, OPENCODE.throughOpenRouter);

    expect(parsed).toMatchObject({
      outcome: "completed",
      text: "The word is hum.",
      tokens: { input: 1364, output: 131, reasoning: 162, cacheRead: 1152, cacheWrite: 0 },
    });
    expect(parsed.costUsd).toBeCloseTo(0.00038566, 10);
  });

  it("fails on an error event, with its message", () => {
    expect(parseRun("opencode", 1, OPENCODE.noSuchModel)).toEqual({
      outcome: "failed",
      error: "Model unavailable: opencode/no-such-model-xyz",
    });
    expect(parseRun("opencode", 1, `${JSON.stringify({ type: "error" })}\n`)).toEqual({
      outcome: "failed",
      error: "OpenCode reported an error.",
    });
  });

  it("reports what the steps that finished had used when the run was stopped", () => {
    expect(reportedSoFar("opencode", OPENCODE.stopped)).toEqual({
      tokens: { input: 1163, output: 47, reasoning: 74, cacheRead: 0, cacheWrite: 0 },
      costUsd: 0.00023495,
    });
  });

  it("reports no cost when no step gave one", () => {
    const uncosted = [
      { type: "text", part: { text: "Done." } },
      { type: "step_finish", part: { tokens: { input: 3, output: 1 } } },
    ]
      .map((event) => JSON.stringify(event))
      .join("\n");

    expect(parseRun("opencode", 0, uncosted)).toEqual({
      outcome: "completed",
      text: "Done.",
      tokens: { input: 3, output: 1 },
    });
  });

  it("fails a run that printed no answer", () => {
    expect(parseRun("opencode", 0, "")).toEqual({
      outcome: "failed",
      error: "`opencode` ended without an answer Hum can read.",
    });
  });
});
