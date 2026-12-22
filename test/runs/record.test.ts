import { describe, expect, it } from "vitest";
import { RunRecordSchema } from "../../src/model/records.js";
import {
  block,
  count,
  isUnderWay,
  itemOf,
  openBlock,
  openRun,
  resumeBuild,
  runId,
  unblock,
  withItem,
} from "../../src/runs/record.js";

const at = (time: string) => new Date(`2026-12-01T${time}:00.250Z`);
const claude = { tool: "claude-code", model: "opus" } as const;
const nobody = { tool: undefined, model: undefined };
const started = () => openRun("shopping-list", "SL-2", claude, at("09:41"));

describe("opening a run", () => {
  it("names the run after its item and the second it started", () => {
    expect(runId("SL-2", at("09:41"))).toBe("SL-2-20261201T094100Z");
  });

  it("starts with the build, by the session's tool and model", () => {
    expect(started()).toEqual({
      id: "SL-2-20261201T094100Z",
      plan: "shopping-list",
      startedAt: "2026-12-01T09:41:00Z",
      items: [
        {
          item: "SL-2",
          startedAt: "2026-12-01T09:41:00Z",
          localFixRounds: 0,
          ciFixRounds: 0,
          reviewCycles: 0,
          steps: [
            {
              step: "build",
              role: "strong-reasoning",
              tool: "claude-code",
              model: "opus",
              startedAt: "2026-12-01T09:41:00Z",
            },
          ],
          blocks: [],
        },
      ],
    });
  });

  it("leaves out the tool and the model nobody reported", () => {
    const [step] = itemOf(openRun("shopping-list", "SL-2", nobody, at("09:41")), "SL-2").steps;
    expect(step).toEqual({ step: "build", role: "strong-reasoning", startedAt: "2026-12-01T09:41:00Z" });
    const [unnamed] = itemOf(
      openRun("shopping-list", "SL-2", { tool: "codex", model: undefined }, at("09:41")),
      "SL-2",
    ).steps;
    expect(unnamed).toMatchObject({ tool: "codex" });
    expect(unnamed).not.toHaveProperty("model");
  });

  it("finds an item in its run, and puts a changed one back", () => {
    const run = started();
    const item = itemOf(run, "SL-2");
    expect(() => itemOf(run, "SL-1")).toThrow("Run SL-2-20261201T094100Z doesn't hold SL-1.");
    const changed = withItem(run, count(item, "review-cycles"));
    expect(itemOf(changed, "SL-2").reviewCycles).toBe(1);
    expect(itemOf(run, "SL-2").reviewCycles).toBe(0);
  });
});

describe("a run under way", () => {
  it("is one whose item can still move", () => {
    const run = started();
    const item = itemOf(run, "SL-2");
    expect(isUnderWay(run, "SL-2")).toBe(true);
    expect(isUnderWay(run, "SL-1")).toBe(false);
    expect(isUnderWay(withItem(run, block(item, "A question.", undefined, at("10:00"))), "SL-2")).toBe(true);
    for (const outcome of ["built", "failed", "skipped"] as const) {
      expect(isUnderWay(withItem(run, { ...item, outcome }), "SL-2")).toBe(false);
    }
    expect(isUnderWay({ ...run, endedAt: "2026-12-01T10:00:00Z" }, "SL-2")).toBe(false);
  });
});

describe("blocking and unblocking", () => {
  it("records the reason, ends the open steps and opens a block", () => {
    const blocked = block(itemOf(started(), "SL-2"), "No design for ticked items.", undefined, at("10:12"));
    expect(blocked).toMatchObject({
      outcome: "blocked",
      blockedReason: "No design for ticked items.",
      steps: [{ step: "build", startedAt: "2026-12-01T09:41:00Z", endedAt: "2026-12-01T10:12:00Z" }],
      blocks: [{ from: "2026-12-01T10:12:00Z", reason: "No design for ticked items." }],
    });
    expect(openBlock(blocked)).toEqual({ from: "2026-12-01T10:12:00Z", reason: "No design for ticked items." });
  });

  it("names the limit that was reached", () => {
    const blocked = block(itemOf(started(), "SL-2"), "It reached its limit.", "time", at("10:12"));
    expect(openBlock(blocked)?.limit).toBe("time");
  });

  it("closes the block and clears the outcome, and the result is still a valid record", () => {
    const item = itemOf(started(), "SL-2");
    const again = unblock(block(item, "A question.", "review-cycles", at("10:12")), at("11:00"));
    expect(again).not.toHaveProperty("outcome");
    expect(again).not.toHaveProperty("blockedReason");
    expect(again.blocks).toEqual([
      { from: "2026-12-01T10:12:00Z", to: "2026-12-01T11:00:00Z", reason: "A question.", limit: "review-cycles" },
    ]);
    expect(openBlock(again)).toBeUndefined();
    const twice = block(again, "Another.", undefined, at("12:00"));
    expect(twice.blocks).toHaveLength(2);
    expect(RunRecordSchema.safeParse(withItem(started(), twice)).success).toBe(true);
  });

  it("has no open block before the first one", () => {
    expect(openBlock(itemOf(started(), "SL-2"))).toBeUndefined();
  });
});

describe("carrying on with the build", () => {
  const item = () => itemOf(started(), "SL-2");

  it("keeps the open step for the same tool and model", () => {
    const before = item();
    expect(resumeBuild(before, claude, at("10:00"))).toBe(before);
  });

  it("keeps the open step for a person in their own terminal", () => {
    const before = item();
    expect(resumeBuild(before, nobody, at("10:00"))).toBe(before);
  });

  it.each([
    ["another tool", { tool: "codex", model: "opus" }],
    ["another model", { tool: "claude-code", model: "haiku" }],
    ["a session whose model isn't reported", { tool: "claude-code", model: undefined }],
  ] as const)("ends the step and opens one for %s", (_, pairing) => {
    const after = resumeBuild(item(), pairing, at("10:00"));
    expect(after.steps).toHaveLength(2);
    expect(after.steps[0]).toMatchObject({ tool: "claude-code", model: "opus", endedAt: "2026-12-01T10:00:00Z" });
    expect(after.steps[1]).toMatchObject({ step: "build", tool: pairing.tool, startedAt: "2026-12-01T10:00:00Z" });
    expect(after.steps[1]?.model).toBe(pairing.model);
    expect(after.steps[1]).not.toHaveProperty("endedAt");
  });

  it("opens a step after a block, which ended the one before", () => {
    const blocked = block(item(), "A question.", undefined, at("10:12"));
    const after = resumeBuild(unblock(blocked, at("11:00")), claude, at("11:00"));
    expect(after.steps.map((step) => [step.startedAt, step.endedAt])).toEqual([
      ["2026-12-01T09:41:00Z", "2026-12-01T10:12:00Z"],
      ["2026-12-01T11:00:00Z", undefined],
    ]);
  });

  it("opens a step for a person too, when none is open", () => {
    const blocked = unblock(block(item(), "A question.", undefined, at("10:12")), at("11:00"));
    expect(resumeBuild(blocked, nobody, at("11:00")).steps).toHaveLength(2);
  });
});

describe("counting", () => {
  it.each([
    ["local-fix-rounds", "localFixRounds"],
    ["ci-fix-rounds", "ciFixRounds"],
    ["review-cycles", "reviewCycles"],
  ] as const)("adds one %s and leaves the rest", (kind, counter) => {
    const item = itemOf(started(), "SL-2");
    const counted = count(count(item, kind), kind);
    expect(counted).toEqual({ ...item, [counter]: 2 });
  });
});
