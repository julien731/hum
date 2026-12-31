// Run records written by hand, the way a run leaves them, for the tests of what is measured from them.

import type { PullRequest } from "../../src/code-host/contract.js";
import type { ItemFacts } from "../../src/metrics/item.js";
import { type ReviewCycle, type RunItem, RunItemSchema, type RunStep } from "../../src/model/records.js";

// The moment the in-memory code host starts its clock at, so that a run and its pull request tell one story.
const START = Date.parse("2026-01-05T09:00:00Z");

/** A moment, in minutes after the first one. */
export const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString().replace(".000Z", "Z");
export const minutes = (n: number) => n * 60_000;

export const CLAUDE = { tool: "claude-code", model: "opus" } as const;
export const GLM = { tool: "opencode", model: "openrouter/z-ai/glm-5.3-flash" } as const;
export const CODEX = { tool: "codex", model: "gpt-5.5" } as const;
export const SONNET = { tool: "claude-code", model: "sonnet" } as const;

const COMMIT = "3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c";

/** A step from one minute to another. Without `to`, it is still open. */
export function step(name: string, from: number, to?: number, given: Partial<RunStep> = {}): RunStep {
  return {
    step: name,
    role: name === "review" ? "different-family" : "strong-reasoning",
    ...(name === "build" ? CLAUDE : name === "review" ? CODEX : CLAUDE),
    startedAt: at(from),
    ...(to === undefined ? {} : { endedAt: at(to) }),
    ...given,
  };
}

/** A review cycle that raised `major` and `minor` findings on `changedLines` lines. */
export function cycle(
  minute: number,
  counted: { major?: number; minor?: number; changedLines: number; commentLines?: number },
  given: Partial<ReviewCycle> = {},
): ReviewCycle {
  const { major = 0, minor = 0, changedLines, commentLines } = counted;
  return {
    commit: COMMIT,
    at: at(minute),
    role: "different-family",
    ...CODEX,
    result: major > 0 ? "fails" : "passes",
    depth: "full",
    independent: true,
    changedLines,
    ...(commentLines === undefined ? {} : { commentLines }),
    verdicts: [{ criterion: "AC-1", verdict: major > 0 ? "fails" : "passes" }],
    findings: { major, minor, fixed: 0 },
    contested: [],
    ...given,
  };
}

/** An item's entry in a run. The schema fills in what a run leaves empty, and refuses what it wouldn't write. */
export function entry(item: string, given: Partial<RunItem> = {}): RunItem {
  return RunItemSchema.parse({
    item,
    startedAt: at(0),
    localFixRounds: 0,
    ciFixRounds: 0,
    reviewCycles: given.reviews?.length ?? 0,
    ...given,
  });
}

export function pull(number: number, given: Partial<PullRequest> = {}): PullRequest {
  const state = given.mergedAt !== undefined ? "merged" : given.readyAt !== undefined ? "ready" : "draft";
  return {
    number,
    author: "olive",
    state,
    branch: `hum/item-${number}`,
    commit: COMMIT,
    description: "",
    openedAt: at(0),
    ...given,
  };
}

/** What Hum holds of an item with one run, or none when `runs` says so. */
export function facts(item: string, given: Partial<ItemFacts> & { entry?: RunItem } = {}): ItemFacts {
  const { entry: one, ...rest } = given;
  return {
    feature: "shopping-list",
    item,
    title: `Item ${item}`,
    runs: one === undefined ? [] : [{ id: `${item}-run`, item: one }],
    pullRequest: undefined,
    commits: undefined,
    changeRequests: undefined,
    reverted: false,
    defects: 0,
    now: new Date(at(600)),
    ...rest,
  };
}
