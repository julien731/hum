import { describe, expect, it } from "vitest";
import { FIGURES, figuresOf, groupByPairing } from "../../src/metrics/groups.js";
import { type ItemMetrics, measureItem } from "../../src/metrics/item.js";
import { at, CLAUDE, CODEX, cycle, entry, facts, GLM, minutes, pull, SONNET, step } from "./records.js";

interface Built {
  by?: typeof CLAUDE | typeof GLM;
  reviewer?: typeof CODEX | typeof SONNET;
  /** How long the build session was open, in minutes. */
  build: number;
  major?: number;
  minor?: number;
  lines: number;
  commentLines: number;
  cost?: number;
  /** Minutes from ready to merged. Left out, the item isn't merged. */
  merged?: number;
  reverted?: boolean;
  defects?: number;
}

/** An item one pairing built and another reviewed in one cycle of ten minutes. */
function item(id: string, built: Built): ItemMetrics {
  const { by = CLAUDE, reviewer = CODEX, build, major = 0, minor = 0, lines, commentLines } = built;
  const run = entry(id, {
    steps: [
      step("build", 0, build, by),
      step("review", build - 10, build, { ...reviewer, ...(built.cost === undefined ? {} : { costUsd: built.cost }) }),
    ],
    reviews: [cycle(build, { major, minor, changedLines: lines, commentLines }, reviewer)],
  });
  const handed =
    built.merged === undefined ? undefined : pull(5, { readyAt: at(build), mergedAt: at(build + built.merged) });
  return measureItem(
    facts(id, {
      entry: run,
      pullRequest: handed,
      commits: handed && [],
      changeRequests: handed && [],
      reverted: built.reverted ?? false,
      defects: built.defects ?? 0,
    }),
  );
}

const ITEMS = [
  item("SL-1", { build: 40, major: 1, lines: 100, commentLines: 10, cost: 0.5, merged: 60, defects: 1 }),
  item("SL-2", { build: 70, minor: 2, lines: 300, commentLines: 6, reviewer: SONNET, merged: 120, reverted: true }),
  item("SL-3", { build: 100, major: 2, minor: 1, lines: 600, commentLines: 4, reviewer: SONNET, cost: 0.25 }),
  item("SL-4", { build: 130, by: GLM, major: 3, lines: 500, commentLines: 90, cost: 0.02, merged: 30 }),
];

describe("the figures for each pairing", () => {
  it("group the items by the tool and model that built them", () => {
    const [claude, glm, ...rest] = groupByPairing(ITEMS, (each) => each.builtBy);

    expect(rest).toEqual([]);
    expect(claude).toMatchObject({ pairing: "claude-code (opus)", by: [CLAUDE], items: ["SL-1", "SL-2", "SL-3"] });
    expect(glm).toMatchObject({
      pairing: "opencode (openrouter/z-ai/glm-5.3-flash)",
      by: [GLM],
      items: ["SL-4"],
    });
  });

  it("group them by the tool and model that reviewed them", () => {
    const groups = groupByPairing(ITEMS, (each) => each.reviewedBy);

    expect(groups.map(({ pairing, items }) => ({ pairing, items }))).toEqual([
      { pairing: "codex (gpt-5.5)", items: ["SL-1", "SL-4"] },
      { pairing: "claude-code (sonnet)", items: ["SL-2", "SL-3"] },
    ]);
  });

  it("give the mean of the items' figures, and how many items each rests on", () => {
    const [claude] = groupByPairing(ITEMS, (each) => each.builtBy);

    expect(claude?.figures).toMatchObject({
      buildingMs: { value: minutes(60), items: 3 },
      machineReviewMs: { value: minutes(10), items: 3 },
      reviewCycles: { value: 1, items: 3 },
      changedLines: { value: 1000 / 3, items: 3 },
      localFixRounds: { value: 0, items: 3 },
      // Two of the three were merged, and two reported a cost.
      personReviewMs: { value: minutes(90), items: 2 },
      costUsd: { value: 0.375, items: 2 },
      defects: { value: 0.5, items: 2 },
      commitsAfterReady: { value: 0, items: 2 },
      changesRequested: { value: 0, items: 2 },
    });
  });

  it("take the rates per 1,000 lines over all the lines the items changed, not the mean of their rates", () => {
    const [claude, glm] = groupByPairing(ITEMS, (each) => each.builtBy);

    expect(claude?.figures).toMatchObject({
      majorPer1000: { value: 3, items: 3 },
      minorPer1000: { value: 3, items: 3 },
      commentLinesPer1000: { value: 20, items: 3 },
    });
    expect(glm?.figures.commentLinesPer1000).toEqual({ value: 180, items: 1 });
  });

  it("count the items that were reverted among the ones merged", () => {
    const [claude, glm] = groupByPairing(ITEMS, (each) => each.builtBy);

    expect(claude?.figures.reverted).toEqual({ value: 1, items: 2 });
    expect(glm?.figures.reverted).toEqual({ value: 0, items: 1 });
  });

  it("leave out a figure none of the items has", () => {
    const unmerged = [item("SL-3", { build: 100, lines: 0, commentLines: 0 })];

    const [group] = groupByPairing(unmerged, (each) => each.builtBy);

    expect(Object.keys(group?.figures ?? {})).toEqual([
      "buildingMs",
      "machineReviewMs",
      "blockedMs",
      "localFixRounds",
      "ciFixRounds",
      "reviewCycles",
      "changedLines",
    ]);
  });

  it("leave a cycle recorded without its comment lines out of their rate only", () => {
    const old = measureItem(
      facts("SL-9", {
        entry: entry("SL-9", { steps: [step("build", 0, 10)], reviews: [cycle(10, { major: 1, changedLines: 400 })] }),
      }),
    );

    const [claude] = groupByPairing([ITEMS[0] as ItemMetrics, old], (each) => each.builtBy);

    expect(claude?.figures.majorPer1000).toEqual({ value: 4, items: 2 });
    expect(claude?.figures.commentLinesPer1000).toEqual({ value: 100, items: 1 });
  });

  it("make a group of their own of the items that changed hands", () => {
    const handed = measureItem(
      facts("SL-5", { entry: entry("SL-5", { steps: [step("build", 0, 10), step("build", 20, 30, GLM)] }) }),
    );

    const groups = groupByPairing([...ITEMS, handed], (each) => each.builtBy);

    expect(groups.map(({ pairing, items }) => ({ pairing, items }))).toEqual([
      { pairing: "claude-code (opus)", items: ["SL-1", "SL-2", "SL-3"] },
      { pairing: "opencode (openrouter/z-ai/glm-5.3-flash)", items: ["SL-4"] },
      { pairing: "claude-code (opus) then opencode (openrouter/z-ai/glm-5.3-flash)", items: ["SL-5"] },
    ]);
  });

  it("put an item nobody built or reviewed yet in no group", () => {
    const untouched = measureItem(facts("SL-6"));

    expect(groupByPairing([untouched], (each) => each.builtBy)).toEqual([]);
    expect(groupByPairing([untouched], (each) => each.reviewedBy)).toEqual([]);
  });
});

describe("an item's figures as numbers", () => {
  it("hold only what was measured, with a revert as one or zero", () => {
    const [first, second, third] = ITEMS.map(figuresOf);

    expect(first).toMatchObject({ reverted: 0, costUsd: 0.5, majorPer1000: 10, defects: 1 });
    expect(second).toMatchObject({ reverted: 1 });
    expect(second).not.toHaveProperty("costUsd");
    expect(third).not.toHaveProperty("reverted");
    expect(Object.keys(first ?? {}).sort()).toEqual([...FIGURES].sort());
  });
});
