// What one item took, worked out from its runs and its pull request (M2/BR-11). Nothing here reads
// anything: read.ts gathers the facts. Nothing is estimated either: a figure Hum has no fact for is
// left out, which isn't zero.

import type { ChangeRequest, PullRequest, PullRequestCommit, PullRequestState } from "../code-host/contract.js";
import type { LimitKind, PassResult, RunItem, RunStep } from "../model/records.js";
import type { AgentTool } from "../model/roles.js";
import { BUILD_STEP, WAITED_ON_REVIEW } from "../runs/record.js";

/** The tool and the model that did some work, as far as the run record names them. */
export interface PairingName {
  tool?: AgentTool;
  model?: string;
}

export interface ItemFacts {
  feature: string;
  item: string;
  title: string;
  /** The item's entry in each run that holds it, oldest first. */
  runs: ReadonlyArray<{ id: string; item: RunItem }>;
  /** The pull request that says where the item stands. */
  pullRequest: PullRequest | undefined;
  /** What that pull request brings, once it was marked ready. Undefined too when the code host can't give them all. */
  commits: readonly PullRequestCommit[] | undefined;
  /** The changes trusted people asked for on it, once it was marked ready. */
  changeRequests: readonly ChangeRequest[] | undefined;
  /** Whether the default branch reverted its merge. */
  reverted: boolean;
  /** How many defect reports name the item. */
  defects: number;
  now: Date;
}

export interface BlockMetrics {
  ms: number;
  reason: string;
  limit?: LimitKind;
  /** The item still waits. */
  open: boolean;
}

export interface ItemMetrics {
  feature: string;
  item: string;
  title: string;
  /** The runs that built it, by ID. Empty when Hum has no run of it on record. */
  runs: string[];
  pullRequest?: { number: number; state: PullRequestState };
  /** The pairings that built it, in the order they took it up. */
  builtBy: PairingName[];
  reviewedBy: PairingName[];
  /** The time its build sessions were open, less the time they waited on the review and the QA pass. */
  buildingMs?: number;
  /** The time its reviews and its QA passes took. */
  machineReviewMs?: number;
  /** From marked ready to merged. */
  personReviewMs?: number;
  /** The time it waited on an answer. The wait for a person's review isn't part of it. */
  blockedMs?: number;
  blocks: BlockMetrics[];
  localFixRounds?: number;
  ciFixRounds?: number;
  reviewCycles?: number;
  /** The strict result of each review cycle, oldest first. */
  reviewResults: PassResult[];
  /** Whether the last review came from another family of models than the builder's. */
  independentReview?: boolean;
  /** The lines the last review was handed. */
  changedLines?: number;
  /** The comment lines among the ones it added. */
  commentLines?: number;
  /** What every review cycle raised. */
  findings?: { major: number; minor: number };
  majorPer1000?: number;
  minorPer1000?: number;
  commentLinesPer1000?: number;
  /** `usd` adds up what `reported` of its `steps` reported. Left out when none did. */
  cost: { usd?: number; steps: number; reported: number };
  /** Undefined until it is merged. */
  reverted?: boolean;
  /** Undefined until its pull request is marked ready, and when the code host can't give all its commits. */
  commitsAfterReady?: number;
  /** Undefined until its pull request is marked ready. */
  changesRequested?: number;
  /** Undefined until it is merged. */
  defects?: number;
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** To one decimal: a rate per 1,000 lines says no more than that. */
export const perThousand = (count: number, lines: number) => Math.round((count * 10_000) / lines) / 10;

function distinct(names: readonly PairingName[]): PairingName[] {
  const seen = new Set<string>();
  return names.filter((name) => {
    const key = `${name.tool ?? ""}\n${name.model ?? ""}`;
    return seen.has(key) ? false : Boolean(seen.add(key));
  });
}

const nameOf = ({ tool, model }: { tool?: AgentTool | undefined; model?: string | undefined }): PairingName => ({
  ...(tool === undefined ? {} : { tool }),
  ...(model === undefined ? {} : { model }),
});

/** A session in a person's own terminal names no tool. It built nothing when an agent's session did. */
function builders(steps: readonly RunStep[]): PairingName[] {
  const built = steps.filter((step) => step.step === BUILD_STEP);
  const inTool = built.filter((step) => step.tool !== undefined);
  return distinct((inTool.length > 0 ? inTool : built).map(nameOf));
}

/** A pairing in words, and several in the order they worked. */
export function pairingLabel(names: readonly PairingName[]): string {
  return names
    .map(({ tool, model }) => (tool === undefined ? "no agent tool" : `${tool} (${model ?? "model not reported"})`))
    .join(" then ");
}

function times(steps: readonly RunStep[], until: number): Pick<ItemMetrics, "buildingMs" | "machineReviewMs"> {
  const lasted = (step: RunStep) =>
    Math.max(0, (step.endedAt === undefined ? until : Date.parse(step.endedAt)) - Date.parse(step.startedAt));
  const build = steps.filter((step) => step.step === BUILD_STEP);
  const headless = steps.filter((step) => step.step !== BUILD_STEP);
  const waited = sum(headless.map(lasted));
  return {
    // A review or a QA pass runs while the build's session waits for it.
    ...(build.length === 0 ? {} : { buildingMs: Math.max(0, sum(build.map(lasted)) - waited) }),
    ...(headless.length === 0 ? {} : { machineReviewMs: waited }),
  };
}

function blocksOf(entries: readonly RunItem[], until: number): BlockMetrics[] {
  return entries
    .flatMap((entry) => entry.blocks)
    .filter((block) => block.reason !== WAITED_ON_REVIEW)
    .map((block) => ({
      ms: Math.max(0, (block.to === undefined ? until : Date.parse(block.to)) - Date.parse(block.from)),
      reason: block.reason,
      ...(block.limit === undefined ? {} : { limit: block.limit }),
      open: block.to === undefined,
    }));
}

function reviewOf(
  entries: readonly RunItem[],
): Pick<
  ItemMetrics,
  | "reviewedBy"
  | "reviewResults"
  | "independentReview"
  | "changedLines"
  | "commentLines"
  | "findings"
  | "majorPer1000"
  | "minorPer1000"
  | "commentLinesPer1000"
> {
  const cycles = entries.flatMap((entry) => entry.reviews);
  const last = cycles.at(-1);
  const named = { reviewedBy: distinct(cycles.map(nameOf)), reviewResults: cycles.map((cycle) => cycle.result) };
  if (last === undefined) return named;
  const findings = {
    major: sum(cycles.map((cycle) => cycle.findings.major)),
    minor: sum(cycles.map((cycle) => cycle.findings.minor)),
  };
  const lines = last.changedLines;
  return {
    ...named,
    independentReview: last.independent,
    changedLines: lines,
    ...(last.commentLines === undefined ? {} : { commentLines: last.commentLines }),
    findings,
    ...(lines === 0
      ? {}
      : {
          majorPer1000: perThousand(findings.major, lines),
          minorPer1000: perThousand(findings.minor, lines),
          ...(last.commentLines === undefined ? {} : { commentLinesPer1000: perThousand(last.commentLines, lines) }),
        }),
  };
}

function costOf(steps: readonly RunStep[]): ItemMetrics["cost"] {
  const reported = steps.flatMap((step) => (step.costUsd === undefined ? [] : [step.costUsd]));
  return {
    ...(reported.length === 0 ? {} : { usd: sum(reported) }),
    steps: steps.length,
    reported: reported.length,
  };
}

function afterHandOver(
  facts: ItemFacts,
): Pick<ItemMetrics, "personReviewMs" | "reverted" | "commitsAfterReady" | "changesRequested" | "defects"> {
  const { pullRequest: pull, commits, changeRequests } = facts;
  if (pull?.readyAt === undefined) return {};
  const ready = Date.parse(pull.readyAt);
  const merged = pull.mergedAt === undefined ? undefined : Date.parse(pull.mergedAt);
  return {
    ...(commits === undefined
      ? {}
      : { commitsAfterReady: commits.filter((commit) => Date.parse(commit.at) > ready).length }),
    ...(changeRequests === undefined ? {} : { changesRequested: changeRequests.length }),
    ...(merged === undefined
      ? {}
      : { personReviewMs: Math.max(0, merged - ready), reverted: facts.reverted, defects: facts.defects }),
  };
}

export function measureItem(facts: ItemFacts): ItemMetrics {
  const { pullRequest: pull } = facts;
  const entries = facts.runs.map((run) => run.item);
  const steps = entries.flatMap((entry) => entry.steps);
  // Nothing ends a run when its pull request is merged: what was still open then ended there.
  const merged = pull?.mergedAt === undefined ? Number.POSITIVE_INFINITY : Date.parse(pull.mergedAt);
  const until = Math.min(facts.now.getTime(), merged);
  const blocks = blocksOf(entries, until);
  const counted =
    entries.length === 0
      ? {}
      : {
          blockedMs: sum(blocks.map((block) => block.ms)),
          localFixRounds: sum(entries.map((entry) => entry.localFixRounds)),
          ciFixRounds: sum(entries.map((entry) => entry.ciFixRounds)),
          reviewCycles: sum(entries.map((entry) => entry.reviewCycles)),
        };
  return {
    feature: facts.feature,
    item: facts.item,
    title: facts.title,
    runs: facts.runs.map((run) => run.id),
    ...(pull === undefined ? {} : { pullRequest: { number: pull.number, state: pull.state } }),
    builtBy: builders(steps),
    ...times(steps, until),
    ...counted,
    blocks,
    ...reviewOf(entries),
    cost: costOf(steps),
    ...afterHandOver(facts),
  };
}
