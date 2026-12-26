import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DiscoveredWorkSchema, isRunActive, isRunStopped, RunRecordSchema, spendOf } from "../../src/model/records.js";
import { repoRoot } from "../helpers.js";

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(repoRoot, "test/fixtures/records", name), "utf8"));

const run = {
  id: "run-1",
  plan: "shopping-list",
  startedAt: "2026-12-01T09:00:00Z",
  items: [
    { item: "SL-1", outcome: "built", reviewCycles: 1, pullRequest: 12 },
    { item: "SL-2", startedAt: "2026-12-01T09:30:00+01:00" },
  ],
};

const step = { step: "build", role: "strong-reasoning", startedAt: "2026-12-01T09:00:00Z" };

describe("run records", () => {
  it("accepts the fixture", () => {
    expect(RunRecordSchema.safeParse(fixture("run.json")).error).toBeUndefined();
  });

  it("accepts a run in progress and fills in defaults", () => {
    const parsed = RunRecordSchema.parse(run);
    expect(parsed.items[1]).toMatchObject({
      localFixRounds: 0,
      ciFixRounds: 0,
      reviewCycles: 0,
      steps: [],
      blocks: [],
    });
    expect(isRunActive(parsed, "SL-2")).toBe(true);
    expect(isRunActive(parsed, "SL-1")).toBe(false);
    expect(isRunActive(parsed, "SL-3")).toBe(false);
    expect(isRunActive({ ...parsed, endedAt: "2026-12-01T10:00:00Z" }, "SL-2")).toBe(false);
  });

  it("tells an item stopped until a person answers from one that is running, over or not started", () => {
    const started = { item: "SL-2", startedAt: "2026-12-01T09:30:00Z" };
    const stopped = { ...started, outcome: "blocked", blockedReason: "Which unit?" };
    const isStopped = (item: object, rest: object = {}) =>
      isRunStopped(RunRecordSchema.parse({ ...run, items: [item], ...rest }), "SL-2");

    expect(isStopped(stopped)).toBe(true);
    expect(isStopped(started)).toBe(false);
    expect(isStopped({ ...started, outcome: "failed" })).toBe(false);
    expect(isStopped({ ...stopped, startedAt: undefined })).toBe(false);
    expect(isStopped(stopped, { endedAt: "2026-12-01T10:00:00Z" })).toBe(false);
    expect(isStopped({ ...stopped, item: "SL-3" })).toBe(false);
  });

  it.each([
    ["no items", { ...run, items: [] }, "a run has at least one item"],
    ["an item twice", { ...run, items: [run.items[0], run.items[0]] }, "an item appears twice in the same run"],
    [
      "a blocked item without a reason",
      { ...run, items: [{ item: "SL-1", outcome: "blocked" }] },
      "a blocked item needs a blockedReason",
    ],
    ["a bad item ID", { ...run, items: [{ item: "sl-1" }] }, "expected an item ID such as M1-2"],
    ["a date without a time zone", { ...run, startedAt: "2026-12-01 09:00" }, "expected an ISO 8601 date and time"],
    ["a negative cost", { ...run, items: [{ item: "SL-1", steps: [{ ...step, costUsd: -1 }] }] }, "Too small"],
    ["an unknown field", { ...run, owner: "x" }, "Unrecognized key"],
    [
      "a step for an unknown role",
      { ...run, items: [{ item: "SL-1", steps: [{ ...step, role: "smart" }] }] },
      "Invalid option",
    ],
    [
      "a step in an unknown tool",
      { ...run, items: [{ item: "SL-1", steps: [{ ...step, tool: "vim" }] }] },
      "Invalid option",
    ],
    [
      "a step that never started",
      { ...run, items: [{ item: "SL-1", steps: [{ step: "build", role: "fast-cheap" }] }] },
      "expected an ISO 8601 date and time",
    ],
    [
      "tokens that aren't whole numbers",
      { ...run, items: [{ item: "SL-1", steps: [{ ...step, tokens: { input: 1.5, output: 2 } }] }] },
      "expected int",
    ],
    [
      "a block on a limit Hum doesn't have",
      { ...run, items: [{ item: "SL-1", blocks: [{ from: "2026-12-01T09:00:00Z", reason: "x", limit: "patience" }] }] },
      "Invalid option",
    ],
    [
      "an earlier block left open",
      {
        ...run,
        items: [
          {
            item: "SL-1",
            blocks: [
              { from: "2026-12-01T09:00:00Z", reason: "First." },
              { from: "2026-12-01T10:00:00Z", reason: "Second." },
            ],
          },
        ],
      },
      "only an item's last block can be open",
    ],
  ])("refuses %s", (_, record, message) => {
    const result = RunRecordSchema.safeParse(record);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message).join("; ")).toContain(message);
  });
});

describe("what a run's steps hold", () => {
  it("keeps the times, the pairing, the tokens and the cost of a step", () => {
    const full = {
      ...step,
      tool: "opencode",
      model: "openrouter/z-ai/glm-5.3-flash",
      endedAt: "2026-12-01T09:20:00Z",
      tokens: { input: 1364, output: 131, reasoning: 162, cacheRead: 1152, cacheWrite: 0 },
      costUsd: 0.00038566,
    };
    const parsed = RunRecordSchema.parse({ ...run, items: [{ item: "SL-1", steps: [full, step] }] });
    expect(parsed.items[0]?.steps).toEqual([full, step]);
  });

  it("adds up the cost the tools reported, and says nothing when none did", () => {
    const priced = (costs: Array<number | undefined>) =>
      RunRecordSchema.parse({
        ...run,
        items: [{ item: "SL-1", steps: costs.map((costUsd) => (costUsd === undefined ? step : { ...step, costUsd })) }],
      }).items[0];
    const some = priced([1.5, undefined, 0.25]);
    const none = priced([undefined, undefined]);
    const free = priced([0]);
    expect(some && spendOf(some)).toBe(1.75);
    expect(none && spendOf(none)).toBeUndefined();
    expect(free && spendOf(free)).toBe(0);
  });
});

describe("discovered work", () => {
  const work = { title: "Empty list crashes", description: "…", foundIn: "SL-2", filedBy: "run-1" };

  it("accepts the fixture", () => {
    expect(DiscoveredWorkSchema.safeParse(fixture("discovered-work.json")).error).toBeUndefined();
  });

  it("starts as a candidate, and is a follow-up unless it says otherwise", () => {
    expect(DiscoveredWorkSchema.parse(work)).toMatchObject({ status: "candidate", kind: "follow-up" });
  });

  it("names the accepted item a defect is in, and only for a defect", () => {
    const { foundIn: _, ...found } = work;
    expect(DiscoveredWorkSchema.safeParse({ ...found, kind: "defect", defectIn: "SL-1" }).success).toBe(true);
    expect(DiscoveredWorkSchema.safeParse({ ...work, kind: "defect" }).success).toBe(false);
    expect(DiscoveredWorkSchema.safeParse({ ...work, kind: "problem", defectIn: "SL-1" }).success).toBe(false);
    expect(DiscoveredWorkSchema.safeParse({ ...found, kind: "problem" }).success).toBe(true);
    expect(DiscoveredWorkSchema.safeParse({ ...work, kind: "bug" }).success).toBe(false);
  });

  it("records the item it became, and only when planned", () => {
    expect(DiscoveredWorkSchema.safeParse({ ...work, status: "planned", plannedAs: "SL-4" }).success).toBe(true);
    expect(DiscoveredWorkSchema.safeParse({ ...work, status: "planned" }).success).toBe(false);
    expect(DiscoveredWorkSchema.safeParse({ ...work, plannedAs: "SL-4" }).success).toBe(false);
  });
});
