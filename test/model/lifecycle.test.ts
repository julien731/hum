import { describe, expect, it } from "vitest";
import {
  canTransition,
  deriveState,
  ITEM_STATES,
  type ItemFacts,
  type ItemState,
  STATE_SOURCES,
} from "../../src/model/lifecycle.js";

const allowed: Array<[ItemState, ItemState]> = [
  ["draft", "approved"],
  ["approved", "ready"],
  ["approved", "draft"],
  ["ready", "running"],
  ["ready", "blocked"],
  ["running", "in-review"],
  ["running", "blocked"],
  ["in-review", "accepted"],
  ["in-review", "blocked"],
  ["blocked", "ready"],
  ["blocked", "running"],
  ["blocked", "in-review"],
];

describe("transitions", () => {
  const pairs = ITEM_STATES.flatMap((from) => ITEM_STATES.map((to) => [from, to] as [ItemState, ItemState]));

  it.each(pairs)("%s → %s", (from, to) => {
    const expected = allowed.some(([a, b]) => a === from && b === to);
    expect(canTransition(from, to)).toBe(expected);
  });

  it("stores only approved and blocked", () => {
    const stored = ITEM_STATES.filter((state) => STATE_SOURCES[state].stored);
    expect(stored).toEqual(["approved", "blocked"]);
  });
});

describe("deriveState", () => {
  const base: ItemFacts = { planApproved: true, dependenciesAccepted: true, runActive: false };
  const cases: Array<[string, Partial<ItemFacts>, ItemState]> = [
    ["plan still a draft", { planApproved: false }, "draft"],
    ["dependencies not accepted", { dependenciesAccepted: false }, "approved"],
    [
      "waiting on dependencies, even with a block recorded",
      { dependenciesAccepted: false, blockedReason: "x" },
      "approved",
    ],
    ["free to start", {}, "ready"],
    ["a run is building it", { runActive: true }, "running"],
    ["its pull request is a draft", { pullRequest: "draft" }, "running"],
    ["its pull request is a draft and a run is building it", { runActive: true, pullRequest: "draft" }, "running"],
    ["its pull request is ready for review", { runActive: true, pullRequest: "ready" }, "in-review"],
    ["its pull request is merged", { pullRequest: "merged" }, "accepted"],
    ["merged even if the plan went back to draft", { planApproved: false, pullRequest: "merged" }, "accepted"],
    ["its pull request was closed", { pullRequest: "closed" }, "ready"],
    ["ready but blocked", { blockedReason: "needs a key" }, "blocked"],
    ["ready but blocked, with an empty reason", { blockedReason: "" }, "blocked"],
    ["running but blocked", { runActive: true, blockedReason: "x" }, "blocked"],
    ["in review but blocked", { pullRequest: "ready", blockedReason: "x" }, "blocked"],
    ["a draft but blocked", { pullRequest: "draft", blockedReason: "x" }, "blocked"],
  ];

  it.each(cases)("%s", (_, facts, expected) => {
    expect(deriveState({ ...base, ...facts })).toBe(expected);
  });
});
