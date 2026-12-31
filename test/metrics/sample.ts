// A feature of four items at every stage, measured: what `hum metrics` prints and what the docs show.

import { groupByPairing } from "../../src/metrics/groups.js";
import { measureItem } from "../../src/metrics/item.js";
import type { Metrics } from "../../src/metrics/read.js";
import { WAITED_ON_REVIEW } from "../../src/runs/record.js";
import { at, cycle, entry, facts, GLM, pull, SONNET, step } from "./records.js";

const ITEMS = [
  // Passed its review the first time, and was merged.
  measureItem(
    facts("SL-1", {
      entry: entry("SL-1", {
        steps: [step("build", 0, 60), step("review", 40, 46, { costUsd: 0.5 }), step("qa", 46, 50, { costUsd: 0.25 })],
        reviews: [cycle(46, { minor: 3, changedLines: 200, commentLines: 12 })],
        blocks: [{ from: at(60), to: at(240), reason: WAITED_ON_REVIEW }],
      }),
      pullRequest: pull(5, { readyAt: at(60), mergedAt: at(240) }),
      commits: [{ commit: "a1", at: at(30) }],
      changeRequests: [],
      defects: 1,
    }),
  ),
  // Took three review cycles, then changes a person asked for. Its merge was reverted.
  measureItem(
    facts("SL-2", {
      entry: entry("SL-2", {
        localFixRounds: 1,
        ciFixRounds: 2,
        steps: [
          step("build", 0, 200),
          step("review", 30, 40, { costUsd: 0.5 }),
          step("qa", 40, 45),
          step("review", 90, 98, { costUsd: 0.5 }),
          step("qa", 98, 100),
          step("review", 150, 155, { costUsd: 0.25 }),
          step("qa", 155, 160),
        ],
        reviews: [
          cycle(40, { major: 2, minor: 1, changedLines: 300, commentLines: 40 }),
          cycle(98, { major: 1, changedLines: 320, commentLines: 30 }),
          cycle(155, { minor: 2, changedLines: 340, commentLines: 17 }),
        ],
      }),
      pullRequest: pull(6, { readyAt: at(200), mergedAt: at(200 + 26 * 60) }),
      commits: [
        { commit: "a1", at: at(30) },
        { commit: "b2", at: at(400) },
      ],
      changeRequests: [{ author: "colin", at: at(300) }],
      reverted: true,
    }),
  ),
  // Blocked on a limit, resumed by another pairing, and waiting on an answer. Nothing reported a cost.
  measureItem(
    facts("SL-3", {
      entry: entry("SL-3", {
        outcome: "blocked",
        blockedReason: "Should a ticked item stay on the list?",
        localFixRounds: 3,
        steps: [step("build", 0, 30, GLM), step("build", 150, 200, GLM), step("review", 180, 190, SONNET)],
        reviews: [cycle(190, { major: 1, changedLines: 80 }, { ...SONNET, independent: false })],
        blocks: [
          {
            from: at(30),
            to: at(150),
            reason: "It reached its limit of 2 local fix rounds.",
            limit: "local-fix-rounds",
          },
          { from: at(200), reason: "Should a ticked item stay on the list?\nThe plan says both." },
        ],
      }),
      pullRequest: pull(7),
      now: new Date(at(260)),
    }),
  ),
  measureItem(facts("SL-10")),
];

export const SAMPLE: Metrics = {
  features: ["shopping-list"],
  items: ITEMS,
  builders: groupByPairing(ITEMS, (item) => item.builtBy),
  reviewers: groupByPairing(ITEMS, (item) => item.reviewedBy),
  ignored: { records: 1, labels: 0, comments: 2, pullRequests: 1 },
};
