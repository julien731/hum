import { describe, expect, it } from "vitest";
import { type QaPass, type ReviewCycle, RunItemSchema, RunRecordSchema } from "../../src/model/records.js";
import {
  block,
  builderOf,
  count,
  handOver,
  isUnderWay,
  itemOf,
  openBlock,
  openRun,
  resumeBuild,
  runId,
  takeBack,
  unblock,
  WAITED_ON_REVIEW,
  withContest,
  withHeadlessStep,
  withItem,
  withQa,
  withReview,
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
          reviews: [],
          qaPasses: [],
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

describe("the runs nobody sits in", () => {
  const item = () => itemOf(started(), "SL-2");
  const codex = { role: "different-family", tool: "codex", model: "gpt-5.5" } as const;
  const cycle = (over: Partial<ReviewCycle> = {}): ReviewCycle => ({
    commit: "9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d",
    at: "2026-12-01T10:06:00Z",
    ...codex,
    result: "fails",
    depth: "light",
    independent: true,
    changedLines: 42,
    verdicts: [{ criterion: "AC-1", verdict: "passes" }],
    findings: { major: 2, minor: 1, fixed: 0 },
    contested: [],
    ...over,
  });

  it("names the tool of the last build step that reported one", () => {
    const built = resumeBuild(block(item(), "A question.", undefined, at("10:00")), nobody, at("10:30"));

    expect(builderOf(built)).toBe("claude-code");
    expect(builderOf(itemOf(openRun("shopping-list", "SL-2", nobody, at("09:41")), "SL-2"))).toBeUndefined();
    expect(builderOf(withHeadlessStep(item(), "review", codex, at("10:02"), { durationMs: 1000 }))).toBe("claude-code");
  });

  it("records a step with what its tool reported, and leaves out what it didn't", () => {
    const measured = withHeadlessStep(item(), "review", codex, at("10:02"), {
      durationMs: 4 * 60_000,
      tokens: { input: 1200, output: 300, cacheRead: 5000 },
      costUsd: 0.37,
    });
    const silent = withHeadlessStep(measured, "qa", { ...claude, role: "strong-reasoning" }, at("10:06"), {
      durationMs: 90_000,
    });

    expect(silent.steps.slice(1)).toEqual([
      {
        step: "review",
        role: "different-family",
        tool: "codex",
        model: "gpt-5.5",
        startedAt: "2026-12-01T10:02:00Z",
        endedAt: "2026-12-01T10:06:00Z",
        tokens: { input: 1200, output: 300, cacheRead: 5000 },
        costUsd: 0.37,
      },
      {
        step: "qa",
        role: "strong-reasoning",
        tool: "claude-code",
        model: "opus",
        startedAt: "2026-12-01T10:06:00Z",
        endedAt: "2026-12-01T10:07:30Z",
      },
    ]);
    expect(RunItemSchema.parse(silent)).toEqual(silent);
  });

  it("counts a review cycle, and settles the one before: fixed unless contested", () => {
    const first = withReview(item(), cycle());
    const contested = withContest(
      withContest(withContest(first, "F1", "A first reason."), "F2", "It is out of scope."),
      "F1",
      "The plan says so.",
    );
    const second = withReview(contested, cycle({ result: "passes", findings: { major: 0, minor: 0, fixed: 0 } }));
    const third = withReview(withReview(item(), cycle({ contested: [] })), cycle());

    expect(first.reviewCycles).toBe(1);
    expect(first.reviews).toEqual([cycle()]);
    expect(contested.reviews[0]?.contested).toEqual([
      { finding: "F2", reason: "It is out of scope." },
      { finding: "F1", reason: "The plan says so." },
    ]);
    expect(second.reviewCycles).toBe(2);
    expect(second.reviews.map((each) => each.findings)).toEqual([
      { major: 2, minor: 1, fixed: 0 },
      { major: 0, minor: 0, fixed: 0 },
    ]);
    expect(third.reviews.map((each) => each.findings.fixed)).toEqual([2, 0]);
    expect(RunItemSchema.parse(second)).toEqual(second);
  });

  it("keeps every QA pass, oldest first", () => {
    const pass: QaPass = {
      commit: cycle().commit,
      at: "2026-12-01T10:09:00Z",
      role: "strong-reasoning",
      ...claude,
      result: "fails",
      verdicts: [],
    };
    const checked = withQa(withQa(item(), pass), { ...pass, result: "passes" });

    expect(checked.qaPasses).toEqual([pass, { ...pass, result: "passes" }]);
  });

  it("stops the clock at the hand-over, and counts the wait as a block when the item is taken back", () => {
    const handed = handOver(item(), at("10:12"));
    const back = takeBack(handed, at("16:00"));

    expect(handed.endedAt).toBe("2026-12-01T10:12:00Z");
    expect(handed.outcome).toBeUndefined();
    expect(handed.steps.every((step) => step.endedAt === "2026-12-01T10:12:00Z")).toBe(true);
    expect(isUnderWay(withItem(started(), handed), "SL-2")).toBe(true);
    expect(back).not.toHaveProperty("endedAt");
    expect(back.blocks).toEqual([
      { from: "2026-12-01T10:12:00Z", to: "2026-12-01T16:00:00Z", reason: WAITED_ON_REVIEW },
    ]);
    expect(openBlock(back)).toBeUndefined();
    expect(takeBack(item(), at("16:00"))).toEqual(item());
  });

  it("keeps the moment of the first hand-over when an item is handed over again", () => {
    const handed = handOver(item(), at("10:12"));
    const again = handOver(handed, at("16:00"));

    expect(again).toEqual(handed);
    expect(takeBack(again, at("17:00")).blocks).toEqual([
      { from: "2026-12-01T10:12:00Z", to: "2026-12-01T17:00:00Z", reason: WAITED_ON_REVIEW },
    ]);
  });
});
