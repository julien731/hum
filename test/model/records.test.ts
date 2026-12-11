import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DiscoveredWorkSchema, isRunActive, RunRecordSchema } from "../../src/model/records.js";
import { repoRoot } from "../helpers.js";

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(repoRoot, "test/fixtures/records", name), "utf8"));

const run = {
  id: "run-1",
  plan: "shopping-list",
  startedAt: "2026-12-01T09:00:00Z",
  items: [
    { item: "SL-1", outcome: "built", reviewCycles: 1, costUsd: 0.42, pullRequest: 12 },
    { item: "SL-2", startedAt: "2026-12-01T09:30:00+01:00" },
  ],
};

describe("run records", () => {
  it("accepts the fixture", () => {
    expect(RunRecordSchema.safeParse(fixture("run.json")).error).toBeUndefined();
  });

  it("accepts a run in progress and fills in defaults", () => {
    const parsed = RunRecordSchema.parse(run);
    expect(parsed.items[1]?.reviewCycles).toBe(0);
    expect(parsed.items[1]?.models).toEqual([]);
    expect(isRunActive(parsed, "SL-2")).toBe(true);
    expect(isRunActive(parsed, "SL-1")).toBe(false);
    expect(isRunActive(parsed, "SL-3")).toBe(false);
    expect(isRunActive({ ...parsed, endedAt: "2026-12-01T10:00:00Z" }, "SL-2")).toBe(false);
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
    ["a negative cost", { ...run, costUsd: -1 }, "Too small"],
    ["an unknown field", { ...run, owner: "x" }, "Unrecognized key"],
    [
      "a model for an unknown role",
      { ...run, items: [{ item: "SL-1", models: [{ step: "build", role: "smart", tool: "codex", model: "m" }] }] },
      "Invalid option",
    ],
  ])("refuses %s", (_, record, message) => {
    const result = RunRecordSchema.safeParse(record);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message).join("; ")).toContain(message);
  });
});

describe("discovered work", () => {
  const work = { title: "Empty list crashes", description: "…", foundIn: "SL-2", filedBy: "run-1" };

  it("accepts the fixture", () => {
    expect(DiscoveredWorkSchema.safeParse(fixture("discovered-work.json")).error).toBeUndefined();
  });

  it("starts as a candidate", () => {
    expect(DiscoveredWorkSchema.parse(work).status).toBe("candidate");
  });

  it("records the item it became, and only when planned", () => {
    expect(DiscoveredWorkSchema.safeParse({ ...work, status: "planned", plannedAs: "SL-4" }).success).toBe(true);
    expect(DiscoveredWorkSchema.safeParse({ ...work, status: "planned" }).success).toBe(false);
    expect(DiscoveredWorkSchema.safeParse({ ...work, plannedAs: "SL-4" }).success).toBe(false);
  });
});
