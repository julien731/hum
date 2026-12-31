import { describe, expect, it } from "vitest";
import { measureItem, pairingLabel, perThousand } from "../../src/metrics/item.js";
import { WAITED_ON_REVIEW } from "../../src/runs/record.js";
import { at, CLAUDE, CODEX, cycle, entry, facts, GLM, minutes, pull, SONNET, step } from "./records.js";

describe("what an item took", () => {
  it("gives every figure of an item that passed its review the first time and was merged", () => {
    const run = entry("SL-1", {
      steps: [step("build", 0, 60), step("review", 40, 46, { costUsd: 0.5 }), step("qa", 46, 50, { costUsd: 0.25 })],
      reviews: [cycle(46, { minor: 3, changedLines: 200, commentLines: 12 })],
      blocks: [{ from: at(60), to: at(240), reason: WAITED_ON_REVIEW }],
      pullRequest: 5,
    });

    const measured = measureItem(
      facts("SL-1", {
        entry: run,
        pullRequest: pull(5, { readyAt: at(60), mergedAt: at(240) }),
        commits: [{ commit: "a1", at: at(30) }],
        changeRequests: [],
      }),
    );

    expect(measured).toEqual({
      feature: "shopping-list",
      item: "SL-1",
      title: "Item SL-1",
      runs: ["SL-1-run"],
      pullRequest: { number: 5, state: "merged" },
      builtBy: [CLAUDE],
      reviewedBy: [CODEX],
      buildingMs: minutes(50),
      machineReviewMs: minutes(10),
      personReviewMs: minutes(180),
      blockedMs: 0,
      blocks: [],
      localFixRounds: 0,
      ciFixRounds: 0,
      reviewCycles: 1,
      reviewResults: ["passes"],
      independentReview: true,
      changedLines: 200,
      commentLines: 12,
      findings: { major: 0, minor: 3 },
      majorPer1000: 0,
      minorPer1000: 15,
      commentLinesPer1000: 60,
      cost: { usd: 0.75, steps: 3, reported: 2 },
      reverted: false,
      commitsAfterReady: 0,
      changesRequested: 0,
      defects: 0,
    });
  });

  it("adds up the findings of three review cycles over the lines the last one read", () => {
    const run = entry("SL-2", {
      localFixRounds: 1,
      ciFixRounds: 2,
      steps: [
        step("build", 0, 200),
        step("review", 30, 40),
        step("qa", 40, 45),
        step("review", 90, 98),
        step("qa", 98, 100),
        step("review", 150, 155),
        step("qa", 155, 160),
      ],
      reviews: [
        cycle(40, { major: 2, minor: 1, changedLines: 300, commentLines: 40 }),
        cycle(98, { major: 1, changedLines: 320, commentLines: 30 }),
        cycle(155, { minor: 2, changedLines: 340, commentLines: 17 }),
      ],
    });

    const measured = measureItem(facts("SL-2", { entry: run }));

    expect(measured).toMatchObject({
      buildingMs: minutes(165),
      machineReviewMs: minutes(35),
      localFixRounds: 1,
      ciFixRounds: 2,
      reviewCycles: 3,
      reviewResults: ["fails", "fails", "passes"],
      changedLines: 340,
      commentLines: 17,
      findings: { major: 3, minor: 3 },
      majorPer1000: 8.8,
      minorPer1000: 8.8,
      commentLinesPer1000: 50,
    });
  });

  it("says how long an item was blocked and why, for one that was resumed and waits again", () => {
    const limit = "It reached its limit of 2 local fix rounds.";
    const question = "Should a ticked item stay on the list?";
    const run = entry("SL-2", {
      outcome: "blocked",
      blockedReason: question,
      steps: [step("build", 0, 30), step("build", 150, 200, GLM)],
      blocks: [
        { from: at(30), to: at(150), reason: limit, limit: "local-fix-rounds" },
        { from: at(200), reason: question },
      ],
    });

    const measured = measureItem(facts("SL-2", { entry: run, now: new Date(at(260)) }));

    expect(measured.blockedMs).toBe(minutes(180));
    expect(measured.blocks).toEqual([
      { ms: minutes(120), reason: limit, limit: "local-fix-rounds", open: false },
      { ms: minutes(60), reason: question, open: true },
    ]);
    expect(measured.buildingMs).toBe(minutes(80));
    expect(measured.builtBy).toEqual([CLAUDE, GLM]);
    expect(measured).not.toHaveProperty("machineReviewMs");
    expect(measured).not.toHaveProperty("personReviewMs");
  });

  it("leaves the wait for a person's review out of the time blocked", () => {
    const run = entry("SL-1", { blocks: [{ from: at(60), reason: WAITED_ON_REVIEW }] });

    expect(measureItem(facts("SL-1", { entry: run }))).toMatchObject({ blockedMs: 0, blocks: [] });
  });

  it("ends what is still open now, or when the pull request was merged", () => {
    const run = entry("SL-1", {
      steps: [step("build", 0), step("review", 20)],
      blocks: [{ from: at(50), reason: "It waits on a design." }],
    });

    const open = measureItem(facts("SL-1", { entry: run, now: new Date(at(100)) }));
    const merged = measureItem(
      facts("SL-1", {
        entry: run,
        now: new Date(at(100)),
        pullRequest: pull(5, { readyAt: at(60), mergedAt: at(70) }),
      }),
    );

    expect(open).toMatchObject({ buildingMs: minutes(20), machineReviewMs: minutes(80), blockedMs: minutes(50) });
    expect(merged).toMatchObject({ buildingMs: minutes(20), machineReviewMs: minutes(50), blockedMs: minutes(20) });
  });

  it("never gives a time below zero", () => {
    const run = entry("SL-1", {
      steps: [step("build", 0, 10), step("review", 0, 30), step("qa", 90)],
      blocks: [{ from: at(95), reason: "It waits on a design." }],
    });

    const measured = measureItem(
      facts("SL-1", { entry: run, pullRequest: pull(5, { readyAt: at(80), mergedAt: at(70) }) }),
    );

    expect(measured).toMatchObject({ buildingMs: 0, machineReviewMs: minutes(30), blockedMs: 0, personReviewMs: 0 });
  });

  describe("cost", () => {
    it("is what the steps reported, with how many of them did", () => {
      const run = entry("SL-1", {
        steps: [step("build", 0, 60), step("review", 40, 46, { costUsd: 0.5 }), step("qa", 46, 50)],
      });

      expect(measureItem(facts("SL-1", { entry: run })).cost).toEqual({ usd: 0.5, steps: 3, reported: 1 });
    });

    it("has no amount when no step reported one, which isn't zero", () => {
      const run = entry("SL-1", { steps: [step("build", 0, 60), step("review", 40, 46)] });

      expect(measureItem(facts("SL-1", { entry: run })).cost).toEqual({ steps: 2, reported: 0 });
    });

    it("keeps a cost of nothing a tool did report", () => {
      const run = entry("SL-1", { steps: [step("review", 40, 46, { costUsd: 0 })] });

      expect(measureItem(facts("SL-1", { entry: run })).cost).toEqual({ usd: 0, steps: 1, reported: 1 });
    });
  });

  describe("the review's figures", () => {
    it("are left out before any review", () => {
      const measured = measureItem(facts("SL-1", { entry: entry("SL-1", { steps: [step("build", 0, 60)] }) }));

      expect(measured.reviewedBy).toEqual([]);
      expect(measured.reviewResults).toEqual([]);
      for (const figure of ["changedLines", "findings", "majorPer1000", "commentLinesPer1000", "independentReview"]) {
        expect(measured).not.toHaveProperty(figure);
      }
    });

    it("give no rate for a change of no line", () => {
      const run = entry("SL-1", { reviews: [cycle(10, { changedLines: 0, commentLines: 0 })] });

      const measured = measureItem(facts("SL-1", { entry: run }));

      expect(measured).toMatchObject({ changedLines: 0, commentLines: 0, findings: { major: 0, minor: 0 } });
      expect(measured).not.toHaveProperty("majorPer1000");
      expect(measured).not.toHaveProperty("commentLinesPer1000");
    });

    it("give no comment lines for a cycle recorded without their count", () => {
      const run = entry("SL-1", { reviews: [cycle(10, { major: 1, changedLines: 86 })] });

      const measured = measureItem(facts("SL-1", { entry: run }));

      expect(measured).toMatchObject({ majorPer1000: 11.6, minorPer1000: 0 });
      expect(measured).not.toHaveProperty("commentLines");
      expect(measured).not.toHaveProperty("commentLinesPer1000");
    });

    it("name each reviewer once, and say when the last review wasn't independent", () => {
      const run = entry("SL-1", {
        reviews: [
          cycle(10, { major: 1, changedLines: 50 }),
          cycle(20, { major: 1, changedLines: 50 }),
          cycle(30, { changedLines: 50 }, { ...SONNET, independent: false }),
        ],
      });

      const measured = measureItem(facts("SL-1", { entry: run }));

      expect(measured.reviewedBy).toEqual([CODEX, SONNET]);
      expect(measured.independentReview).toBe(false);
    });
  });

  describe("who built it", () => {
    it("is each pairing once, in the order they took it up", () => {
      const run = entry("SL-1", {
        steps: [step("build", 0, 10), step("build", 20, 30, GLM), step("build", 40, 50), step("review", 50, 55)],
      });

      expect(measureItem(facts("SL-1", { entry: run })).builtBy).toEqual([CLAUDE, GLM]);
    });

    it("isn't a person's own terminal when an agent's session built too", () => {
      const terminal = { tool: undefined, model: undefined };
      const run = entry("SL-1", { steps: [step("build", 0, 10, terminal), step("build", 20, 30)] });
      const byHand = entry("SL-1", { steps: [step("build", 0, 10, terminal)] });

      expect(measureItem(facts("SL-1", { entry: run })).builtBy).toEqual([CLAUDE]);
      expect(measureItem(facts("SL-1", { entry: byHand })).builtBy).toEqual([{}]);
    });

    it("keeps a tool that didn't report its model", () => {
      const run = entry("SL-1", { steps: [step("build", 0, 10, { tool: "codex", model: undefined })] });

      expect(measureItem(facts("SL-1", { entry: run })).builtBy).toEqual([{ tool: "codex" }]);
    });
  });

  describe("after the hand-over", () => {
    const run = entry("SL-1", { steps: [step("build", 0, 60)] });

    it("has nothing to say of a pull request that is still a draft", () => {
      const measured = measureItem(facts("SL-1", { entry: run, pullRequest: pull(5) }));

      expect(measured.pullRequest).toEqual({ number: 5, state: "draft" });
      for (const figure of ["personReviewMs", "reverted", "commitsAfterReady", "changesRequested", "defects"]) {
        expect(measured).not.toHaveProperty(figure);
      }
    });

    it("counts the commits pushed after it was marked ready and the changes people asked for", () => {
      const measured = measureItem(
        facts("SL-1", {
          entry: run,
          pullRequest: pull(5, { readyAt: at(60) }),
          commits: [
            { commit: "a1", at: at(30) },
            { commit: "b2", at: at(60) },
            { commit: "c3", at: at(61) },
            { commit: "d4", at: at(90) },
          ],
          changeRequests: [{ author: "colin", at: at(70) }],
          defects: 2,
        }),
      );

      expect(measured).toMatchObject({ commitsAfterReady: 2, changesRequested: 1 });
      for (const figure of ["personReviewMs", "reverted", "defects"]) expect(measured).not.toHaveProperty(figure);
    });

    it("says of a merged item whether it was reverted and how many defects were reported in it", () => {
      const measured = measureItem(
        facts("SL-1", {
          entry: run,
          pullRequest: pull(5, { readyAt: at(60), mergedAt: at(90) }),
          reverted: true,
          defects: 2,
        }),
      );

      expect(measured).toMatchObject({ personReviewMs: minutes(30), reverted: true, defects: 2 });
      expect(measured).not.toHaveProperty("commitsAfterReady");
      expect(measured).not.toHaveProperty("changesRequested");
    });
  });

  it("adds up the runs of an item that had several", () => {
    const first = entry("SL-1", {
      localFixRounds: 2,
      steps: [step("build", 0, 30), step("review", 20, 25, { costUsd: 0.25 })],
      reviews: [cycle(25, { major: 1, changedLines: 100, commentLines: 4 })],
      blocks: [{ from: at(30), to: at(40), reason: "It reached its limit of 2 local fix rounds." }],
    });
    const second = entry("SL-1", {
      ciFixRounds: 1,
      steps: [step("build", 100, 130, GLM), step("review", 120, 125, { costUsd: 0.5 })],
      reviews: [cycle(125, { minor: 1, changedLines: 200, commentLines: 10 })],
    });

    const measured = measureItem(
      facts("SL-1", {
        runs: [
          { id: "run-1", item: first },
          { id: "run-2", item: second },
        ],
      }),
    );

    expect(measured).toMatchObject({
      runs: ["run-1", "run-2"],
      builtBy: [CLAUDE, GLM],
      buildingMs: minutes(50),
      machineReviewMs: minutes(10),
      blockedMs: minutes(10),
      localFixRounds: 2,
      ciFixRounds: 1,
      reviewCycles: 2,
      changedLines: 200,
      findings: { major: 1, minor: 1 },
      majorPer1000: 5,
      commentLinesPer1000: 50,
      cost: { usd: 0.75, steps: 4, reported: 2 },
    });
  });

  it("gives no figure for an item Hum has no run of, rather than zeros", () => {
    expect(measureItem(facts("SL-3"))).toEqual({
      feature: "shopping-list",
      item: "SL-3",
      title: "Item SL-3",
      runs: [],
      builtBy: [],
      reviewedBy: [],
      reviewResults: [],
      blocks: [],
      cost: { steps: 0, reported: 0 },
    });
  });
});

describe("a rate per 1,000 lines", () => {
  it("is given to one decimal", () => {
    expect(perThousand(1, 3)).toBe(333.3);
    expect(perThousand(2, 3000)).toBe(0.7);
    expect(perThousand(0, 86)).toBe(0);
  });
});

describe("a pairing in words", () => {
  it("names the tool and its model, and says what isn't known", () => {
    expect(pairingLabel([CLAUDE])).toBe("claude-code (opus)");
    expect(pairingLabel([{ tool: "codex" }])).toBe("codex (model not reported)");
    expect(pairingLabel([{}])).toBe("no agent tool");
    expect(pairingLabel([CLAUDE, GLM])).toBe("claude-code (opus) then opencode (openrouter/z-ai/glm-5.3-flash)");
  });
});
