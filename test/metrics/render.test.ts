import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { groupByPairing } from "../../src/metrics/groups.js";
import { type ItemMetrics, measureItem } from "../../src/metrics/item.js";
import type { Metrics } from "../../src/metrics/read.js";
import { money, renderMetrics, span } from "../../src/metrics/render.js";
import { repoRoot } from "../helpers.js";
import { at, cycle, entry, facts, pull, step } from "./records.js";
import { SAMPLE } from "./sample.js";

const NOTHING_IGNORED = { records: 0, labels: 0, comments: 0, pullRequests: 0 };

function metricsOf(items: ItemMetrics[], given: Partial<Metrics> = {}): Metrics {
  return {
    features: ["shopping-list"],
    items,
    builders: groupByPairing(items, (item) => item.builtBy),
    reviewers: groupByPairing(items, (item) => item.reviewedBy),
    ignored: NOTHING_IGNORED,
    ...given,
  };
}

/** An item built in an hour and reviewed once, which reported what the review cost. */
const reviewed = (id: string, costUsd: number) =>
  measureItem(
    facts(id, {
      entry: entry(id, {
        steps: [step("build", 0, 60), step("review", 40, 50, { costUsd })],
        reviews: [cycle(50, { minor: 1, changedLines: 250, commentLines: 10 })],
      }),
    }),
  );

describe("the measurements in words", () => {
  it("show each item, then each pairing, and mark what rests on fewer than three items", () => {
    expect(renderMetrics(SAMPLE)).toBe(`Measurements of shopping-list: 4 items, 3 with a run on record.

Time and cost
  Item   Building  Machine review  Person's review  Blocked  Cost
  SL-1   50m       10m             3h               0s       $0.75 for 2 of 3 steps
  SL-2   2h 45m    35m             26h              0s       $1.25 for 3 of 7 steps
  SL-3   1h 10m    10m             –                3h       not measured
  SL-10  –         –               –                –        –

Fix rounds and review cycles
  Item   Local fix rounds  CI fix rounds  Review cycles
  SL-1   0                 0              1
  SL-2   1                 2              3
  SL-3   3                 0              1
  SL-10  –                 –              –

Findings and comments, per 1,000 changed lines
  Item   Changed lines  Major findings  Minor findings  Comment lines
  SL-1   200            0.0             15.0            60.0
  SL-2   340            8.8             8.8             50.0
  SL-3   80             12.5            0.0             not measured
  SL-10  –              –               –               –

After the hand-over
  Item   Reverted  Commits after ready  Changes requested  Defects
  SL-1   no        0                    0                  1
  SL-2   yes       1                    1                  0
  SL-3   –         –                    –                  –
  SL-10  –         –                    –                  –

Who built and reviewed
  SL-1   built by claude-code (opus), reviewed by codex (gpt-5.5): passes
  SL-2   built by claude-code (opus), reviewed by codex (gpt-5.5): fails, fails, passes
  SL-3   built by opencode (openrouter/z-ai/glm-5.3-flash), reviewed by claude-code (sonnet), not independent: fails
  SL-10  no run on record

Blocked, and why
  SL-3   2h: It reached its limit of 2 local fix rounds.
  SL-3   1h so far: Should a ticked item stay on the list?

By the tool and model that built
  Time and cost
    Pairing                                   Items  Building  Machine review  Person's review  Blocked  Cost
    claude-code (opus)                        2      1h 47m*   22m*            14h 30m*         0s*      $1.00 for 5 of 10 steps*
    opencode (openrouter/z-ai/glm-5.3-flash)  1      1h 10m*   10m*            –                3h*      not measured
  Fix rounds and review cycles
    Pairing                                   Items  Local fix rounds  CI fix rounds  Review cycles
    claude-code (opus)                        2      0.5*              1*             2*
    opencode (openrouter/z-ai/glm-5.3-flash)  1      3*                0*             1*
  Findings and comments, per 1,000 changed lines
    Pairing                                   Items  Changed lines  Major findings  Minor findings  Comment lines
    claude-code (opus)                        2      270*           5.6*            11.1*           53.7*
    opencode (openrouter/z-ai/glm-5.3-flash)  1      80*            12.5*           0.0*            –
  After the hand-over
    Pairing                                   Items  Reverted  Commits after ready  Changes requested  Defects
    claude-code (opus)                        2      1 of 2*   0.5*                 0.5*               0.5*
    opencode (openrouter/z-ai/glm-5.3-flash)  1      –         –                    –                  –

By the tool and model that reviewed
  Time and cost
    Pairing               Items  Building  Machine review  Person's review  Blocked  Cost
    codex (gpt-5.5)       2      1h 47m*   22m*            14h 30m*         0s*      $1.00 for 5 of 10 steps*
    claude-code (sonnet)  1      1h 10m*   10m*            –                3h*      not measured
  Fix rounds and review cycles
    Pairing               Items  Local fix rounds  CI fix rounds  Review cycles
    codex (gpt-5.5)       2      0.5*              1*             2*
    claude-code (sonnet)  1      3*                0*             1*
  Findings and comments, per 1,000 changed lines
    Pairing               Items  Changed lines  Major findings  Minor findings  Comment lines
    codex (gpt-5.5)       2      270*           5.6*            11.1*           53.7*
    claude-code (sonnet)  1      80*            12.5*           0.0*            –
  After the hand-over
    Pairing               Items  Reverted  Commits after ready  Changes requested  Defects
    codex (gpt-5.5)       2      1 of 2*   0.5*                 0.5*               0.5*
    claude-code (sonnet)  1      –         –                    –                  –

A pairing's figures are the means of its items', except the three per 1,000 lines, which are taken over
all the lines its items changed, and Reverted, which counts the items.
* rests on fewer than three items.

Ignored: 1 record, 2 comments and 1 pull request from people this project doesn't trust.
`);
  });

  it("are what docs/measurements.md shows", () => {
    const doc = readFileSync(join(repoRoot, "docs/measurements.md"), "utf8");

    expect(doc).toContain(`<!-- example: test/metrics/sample.ts -->\n\`\`\`text\n${renderMetrics(SAMPLE)}\`\`\`\n`);
  });

  it("say only that a feature has no item", () => {
    expect(renderMetrics(metricsOf([], { features: ["pantry"] }))).toBe(
      "Measurements of pantry: 0 items, 0 with a run on record.\n",
    );
  });

  it("name every feature when there are several", () => {
    const text = renderMetrics(metricsOf([measureItem(facts("SL-1"))], { features: ["shopping-list", "pantry"] }));

    expect(text.split("\n")[0]).toBe(
      "Measurements of 2 features (shopping-list, pantry): 1 item, 0 with a run on record.",
    );
  });

  it("leave out the pairings, the notes and what was ignored when there is none of them", () => {
    const text = renderMetrics(metricsOf([measureItem(facts("SL-1"))]));

    expect(text).toContain("Who built and reviewed\n  SL-1  no run on record\n\nBlocked, and why\n  nothing\n");
    expect(text).not.toContain("By the tool and model");
    expect(text).not.toContain("A pairing's figures");
    expect(text).not.toContain("rests on fewer than three items");
    expect(text).not.toContain("Ignored");
  });

  it("say that an item nobody reviewed yet wasn't, and that one handed over isn't merged yet", () => {
    const waiting = measureItem(
      facts("SL-1", {
        entry: entry("SL-1", { steps: [step("build", 0, 60)] }),
        pullRequest: pull(5, { readyAt: at(60) }),
        commits: [],
        changeRequests: [],
      }),
    );

    const text = renderMetrics(metricsOf([waiting]));

    expect(text).toContain("  SL-1  1h        –               not merged yet   0s       not measured\n");
    expect(text).toContain("  SL-1  built by claude-code (opus), not reviewed yet\n");
    expect(text).toContain("  SL-1  –         0                    0                  –\n");
  });

  it("say that the commits after ready weren't measured when the code host couldn't give them all", () => {
    const cut = measureItem(
      facts("SL-1", {
        entry: entry("SL-1", { steps: [step("build", 0, 60)] }),
        pullRequest: pull(5, { readyAt: at(60) }),
        commits: undefined,
        changeRequests: [],
      }),
    );

    expect(renderMetrics(metricsOf([cut]))).toContain("  SL-1  –         not measured         0                  –\n");
  });

  it("leave the mark off a pairing's figures that rest on three items or more", () => {
    const items = [reviewed("SL-1", 0.004), reviewed("SL-2", 0.004), reviewed("SL-3", 0.004)];

    const text = renderMetrics(metricsOf(items));

    expect(text).toContain(
      "    claude-code (opus)  3      50m       10m             –                0s       $0.0040 for 3 of 6 steps\n",
    );
    expect(text).toContain("    claude-code (opus)  3      250            0.0             4.0             40.0\n");
    expect(text).toContain("A pairing's figures are the means of its items'");
    expect(text).not.toContain("*");
  });

  it("say what was ignored, whatever it was", () => {
    const text = renderMetrics(metricsOf([measureItem(facts("SL-1"))], { ignored: { ...NOTHING_IGNORED, labels: 2 } }));

    expect(text.endsWith("\n\nIgnored: 2 labels from people this project doesn't trust.\n")).toBe(true);
  });
});

describe("a length of time in words", () => {
  it("is said in the unit a person would use", () => {
    expect(span(0)).toBe("0s");
    expect(span(59_400)).toBe("59s");
    expect(span(59_600)).toBe("1m");
    expect(span(59 * 60_000)).toBe("59m");
    expect(span(60 * 60_000)).toBe("1h");
    expect(span(135 * 60_000)).toBe("2h 15m");
    expect(span(47 * 3_600_000)).toBe("47h");
    expect(span(48 * 3_600_000)).toBe("2d");
    expect(span(77 * 3_600_000 + 20 * 60_000)).toBe("3d 5h");
  });
});

describe("an amount of money in words", () => {
  it("keeps the fractions of a cent a cheap model costs", () => {
    expect(money(0)).toBe("$0.00");
    expect(money(0.0042)).toBe("$0.0042");
    expect(money(0.1)).toBe("$0.10");
    expect(money(12.5)).toBe("$12.50");
  });
});
