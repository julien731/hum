import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS, type Limits } from "../../src/formats/config.js";
import { type RunItem, RunItemSchema } from "../../src/model/records.js";
import {
  allowanceOf,
  budgetLine,
  duration,
  exhausted,
  leftOf,
  limitsText,
  limitWords,
  usageOf,
} from "../../src/runs/budget.js";

const at = (time: string) => new Date(`2026-12-01T${time}:00Z`);
const item = (more: object = {}): RunItem =>
  RunItemSchema.parse({ item: "SL-2", startedAt: "2026-12-01T09:00:00Z", ...more });
const step = { step: "build", role: "strong-reasoning", startedAt: "2026-12-01T09:00:00Z" };
const limits: Limits = { ...DEFAULT_LIMITS, spendUsd: 20 };

describe("what a run has used", () => {
  it("counts the time since the item started", () => {
    expect(usageOf(item(), at("10:12")).elapsedMs).toBe(72 * 60_000);
    expect(usageOf(item(), at("09:00")).elapsedMs).toBe(0);
  });

  it("stops the clock when the item ended", () => {
    expect(usageOf(item({ endedAt: "2026-12-01T09:30:00Z" }), at("17:00")).elapsedMs).toBe(30 * 60_000);
  });

  it("leaves out the time spent blocked, whether or not the block is over", () => {
    const blocks = [{ from: "2026-12-01T09:30:00Z", to: "2026-12-01T11:30:00Z", reason: "A question." }];
    expect(usageOf(item({ blocks }), at("12:00")).elapsedMs).toBe(60 * 60_000);

    const waiting = [...blocks, { from: "2026-12-01T12:00:00Z", reason: "Another question." }];
    expect(usageOf(item({ blocks: waiting }), at("12:00")).elapsedMs).toBe(60 * 60_000);
    // However long the answer takes.
    expect(usageOf(item({ blocks: waiting }), new Date("2026-12-09T08:00:00Z")).elapsedMs).toBe(60 * 60_000);
  });

  it("counts nothing before the item starts", () => {
    expect(usageOf(RunItemSchema.parse({ item: "SL-2" }), at("12:00")).elapsedMs).toBe(0);
  });

  it("reports the rounds, the cycles and what the tools said they spent", () => {
    const used = item({
      localFixRounds: 1,
      ciFixRounds: 2,
      reviewCycles: 3,
      steps: [{ ...step, costUsd: 0.75 }, step, { ...step, costUsd: 0.38 }],
    });
    expect(usageOf(used, at("09:00"))).toEqual({
      elapsedMs: 0,
      localFixRounds: 1,
      ciFixRounds: 2,
      reviewCycles: 3,
      spendUsd: 1.13,
    });
    expect(usageOf(item({ steps: [step] }), at("09:00")).spendUsd).toBeUndefined();
  });
});

describe("what a run may use", () => {
  it("is the project's limits until a block on one of them is lifted", () => {
    expect(allowanceOf(item(), limits)).toEqual(limits);
    const asked = [{ from: "2026-12-01T09:30:00Z", reason: "A question." }];
    expect(allowanceOf(item({ blocks: asked }), limits)).toEqual(limits);
    const waiting = [{ from: "2026-12-01T09:30:00Z", reason: "A limit.", limit: "review-cycles" }];
    expect(allowanceOf(item({ blocks: waiting }), limits)).toEqual(limits);
  });

  it.each([
    ["local-fix-rounds", { localFixRounds: 4 }],
    ["ci-fix-rounds", { ciFixRounds: 4 }],
    ["review-cycles", { reviewCycles: 6 }],
    ["time", { hours: 12 }],
    ["spending", { spendUsd: 40 }],
  ] as const)("grants %s once more for each lifted block on it", (limit, granted) => {
    const lifted = { from: "2026-12-01T09:30:00Z", to: "2026-12-01T10:00:00Z", reason: "A limit.", limit };
    expect(allowanceOf(item({ blocks: [lifted] }), limits)).toEqual({ ...limits, ...granted });
  });

  it("grants time and spending on top of what the run had used when it stopped past the limit", () => {
    const late = { from: "2026-12-01T18:00:00Z", to: "2026-12-02T08:00:00Z", reason: "A limit." };
    expect(allowanceOf(item({ blocks: [{ ...late, limit: "time" }] }), limits).hours).toBe(15);

    const spent = { ...step, costUsd: 31, endedAt: "2026-12-01T18:00:00Z" };
    const since = { ...step, costUsd: 4, startedAt: "2026-12-02T08:00:00Z" };
    const stopped = item({ steps: [spent, since], blocks: [{ ...late, limit: "spending" }] });
    expect(allowanceOf(stopped, limits).spendUsd).toBe(51);
  });

  it("grants again from the second stop, not from the first", () => {
    const first = { from: "2026-12-01T18:00:00Z", to: "2026-12-02T08:00:00Z", reason: "A limit.", limit: "time" };
    const second = { from: "2026-12-02T14:00:00Z", to: "2026-12-02T15:00:00Z", reason: "A limit.", limit: "time" };
    expect(allowanceOf(item({ blocks: [first, second] }), limits).hours).toBe(21);
  });

  it("grants one round when the limit is none at all", () => {
    const lifted = {
      from: "2026-12-01T09:30:00Z",
      to: "2026-12-01T10:00:00Z",
      reason: "A limit.",
      limit: "local-fix-rounds",
    };
    const none = { ...limits, localFixRounds: 0 };
    expect(allowanceOf(item({ blocks: [lifted] }), none).localFixRounds).toBe(1);
    expect(
      allowanceOf(
        item({ blocks: [lifted, { ...lifted, from: "2026-12-01T10:30:00Z", to: "2026-12-01T11:00:00Z" }] }),
        none,
      ).localFixRounds,
    ).toBe(2);
  });

  it("keeps spending unlimited when the project sets no limit", () => {
    const lifted = { from: "2026-12-01T09:30:00Z", to: "2026-12-01T10:00:00Z", reason: "A limit.", limit: "spending" };
    expect(allowanceOf(item({ blocks: [lifted] }), DEFAULT_LIMITS).spendUsd).toBeUndefined();
  });

  it("says how many rounds and cycles are left, never less than none", () => {
    const usage = usageOf(item({ localFixRounds: 1, reviewCycles: 5 }), at("09:00"));
    expect(leftOf("local-fix-rounds", usage, limits)).toBe(1);
    expect(leftOf("ci-fix-rounds", usage, limits)).toBe(2);
    expect(leftOf("review-cycles", usage, limits)).toBe(0);
  });
});

describe("the limits that run out by themselves", () => {
  it("is the time, once the run time reaches it", () => {
    expect(exhausted(usageOf(item(), at("14:59")), limits)).toBeUndefined();
    expect(exhausted(usageOf(item(), at("15:00")), limits)).toBe("time");
  });

  it("is the spending, once the tools report that much", () => {
    const spent = (costUsd: number) => usageOf(item({ steps: [{ ...step, costUsd }] }), at("09:00"));
    expect(exhausted(spent(19.99), limits)).toBeUndefined();
    expect(exhausted(spent(20), limits)).toBe("spending");
    expect(exhausted(spent(500), DEFAULT_LIMITS)).toBeUndefined();
    // A tool that reports nothing has spent nothing Hum can count.
    expect(exhausted(usageOf(item({ steps: [step] }), at("09:00")), limits)).toBeUndefined();
  });
});

describe("the budget line", () => {
  const used = { localFixRounds: 1, steps: [{ ...step, costUsd: 1.13 }] };

  it("shows what is used and left, and says when spending isn't measured", () => {
    expect(budgetLine("SL-2", usageOf(item({ localFixRounds: 1 }), at("10:12")), DEFAULT_LIMITS)).toBe(
      "Budget for SL-2: time 1h 12m of 6h (4h 48m left) | local fix rounds 1 of 2 (1 left) | CI fix rounds 0 of 2 (2 left) | review cycles 0 of 3 (3 left) | spending not measured",
    );
  });

  it("shows the spending a tool reported, with no limit", () => {
    expect(budgetLine("SL-2", usageOf(item(used), at("10:12")), DEFAULT_LIMITS)).toMatch(
      / \| spent \$1\.13, with no limit$/,
    );
  });

  it("shows the spending against the project's limit", () => {
    expect(budgetLine("SL-2", usageOf(item(used), at("10:12")), limits)).toMatch(
      / \| spent \$1\.13 of \$20\.00 \(\$18\.87 left\)$/,
    );
    expect(budgetLine("SL-2", usageOf(item(), at("10:12")), limits)).toMatch(/ \| spending not measured$/);
  });

  it("never shows less than nothing left", () => {
    const over = item({ reviewCycles: 4, steps: [{ ...step, costUsd: 25 }] });
    expect(budgetLine("SL-2", usageOf(over, at("16:30")), limits)).toBe(
      "Budget for SL-2: time 7h 30m of 6h (0m left) | local fix rounds 0 of 2 (2 left) | CI fix rounds 0 of 2 (2 left) | review cycles 4 of 3 (0 left) | spent $25.00 of $20.00 ($0.00 left)",
    );
  });

  it("is one line", () => {
    expect(budgetLine("SL-2", usageOf(item(used), at("10:12")), limits)).not.toContain("\n");
  });
});

describe("limits in words", () => {
  it.each([
    [0, "0m"],
    [59, "59m"],
    [60, "1h"],
    [72, "1h 12m"],
    [360, "6h"],
  ])("writes %i minutes as %s", (minutes, text) => {
    expect(duration(minutes * 60_000)).toBe(text);
  });

  it("names a limit as it was reached", () => {
    expect(limitWords("local-fix-rounds", limits)).toBe("2 local fix rounds");
    expect(limitWords("ci-fix-rounds", { ...limits, ciFixRounds: 1 })).toBe("1 CI fix round");
    expect(limitWords("review-cycles", limits)).toBe("3 review cycles");
    expect(limitWords("time", { ...limits, hours: 1.5 })).toBe("1h 30m of run time");
    expect(limitWords("spending", limits)).toBe("$20.00 of spending");
  });

  it("lists every limit for the brief", () => {
    expect(limitsText(DEFAULT_LIMITS)).toBe(
      "2 local fix rounds, 2 CI fix rounds, 3 review cycles, 6h of run time, not counting time spent blocked, and no limit on spending",
    );
    expect(limitsText(limits)).toMatch(/, and \$20\.00 of reported spending$/);
  });
});
