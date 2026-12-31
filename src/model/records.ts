// Records Hum keeps in the control room, which adapters store as JSON. These schemas are the single
// definition of their shape.

import { z } from "zod";
import { AGENT_TOOLS, ROLES } from "./roles.js";

const itemId = z.string().regex(/^[A-Z][A-Z0-9]*-\d+$/, { error: "expected an item ID such as M1-2" });
const timestamp = z.iso.datetime({ offset: true, error: "expected an ISO 8601 date and time" });
const count = z.int().nonnegative().default(0);
const commit = z.string().regex(/^[0-9a-f]{7,64}$/, { error: "expected a commit ID" });

export const ITEM_OUTCOMES = ["built", "blocked", "failed", "skipped"] as const;

/** What an item's run is limited in. See `limits` in hum/config.yaml. */
export const LIMIT_KINDS = ["local-fix-rounds", "ci-fix-rounds", "review-cycles", "time", "spending"] as const;
export type LimitKind = (typeof LIMIT_KINDS)[number];

/**
 * One stretch of work on an item by one pairing of tool and model: building, a review cycle, a QA
 * pass. Kept even when pull requests leave out the AI disclosure, so results can be compared across
 * models.
 */
export const RunStepSchema = z.strictObject({
  step: z.string().min(1),
  role: z.enum(ROLES),
  /** Left out when the step didn't run inside an agent tool. */
  tool: z.enum(AGENT_TOOLS).optional(),
  /** Left out when the tool didn't report it. */
  model: z.string().min(1).optional(),
  startedAt: timestamp,
  endedAt: timestamp.optional(),
  /** As the tool reported them. Left out when it reported none. */
  tokens: z
    .strictObject({
      input: z.int().nonnegative(),
      output: z.int().nonnegative(),
      reasoning: z.int().nonnegative().optional(),
      cacheRead: z.int().nonnegative().optional(),
      cacheWrite: z.int().nonnegative().optional(),
    })
    .optional(),
  /** As the tool reported it, never estimated. Left out when it reported none. */
  costUsd: z.number().nonnegative().optional(),
});

export type RunStep = z.infer<typeof RunStepSchema>;

/** A time the item waited on a person. Without `to`, it still does. */
export const RunBlockSchema = z.strictObject({
  from: timestamp,
  to: timestamp.optional(),
  reason: z.string().min(1),
  /** The limit that was reached, when that is why. */
  limit: z.enum(LIMIT_KINDS).optional(),
});

export const CI_RESULTS = ["passing", "failing", "absent"] as const;
/** What CI answered once it had finished. `absent`: the project has no CI. */
export type CiResult = (typeof CI_RESULTS)[number];

/** The last run of the project's checks. A push asks that every one passed on the commit it pushes. */
export const ChecksRunSchema = z.strictObject({
  commit,
  at: timestamp,
  results: z.array(z.strictObject({ name: z.string().min(1), passed: z.boolean() })),
});

export type ChecksRun = z.infer<typeof ChecksRunSchema>;

export function checksPassed(checks: ChecksRun): boolean {
  return checks.results.every((result) => result.passed);
}

export const VERDICTS = ["passes", "fails", "cant-tell"] as const;
/** What a pass says of one acceptance criterion. `cant-tell`: it couldn't be shown either way. */
export type Verdict = (typeof VERDICTS)[number];

export const PASS_RESULTS = ["passes", "fails"] as const;
/** Strict: `passes` only when every criterion passes and nothing major is left open (M2/BR-5). */
export type PassResult = (typeof PASS_RESULTS)[number];

export const REVIEW_DEPTHS = ["light", "full"] as const;
export type ReviewDepth = (typeof REVIEW_DEPTHS)[number];

const criterionId = z.string().regex(/^AC-\d+$/, { error: "expected a criterion ID such as AC-2" });

/** The role, the tool and the model a run with nobody in the session was given. */
const headless = { role: z.enum(ROLES), tool: z.enum(AGENT_TOOLS), model: z.string().min(1) };

/**
 * One cycle of the final review. Its findings and the evidence of its verdicts are in the comment it
 * left on the pull request: the record keeps what is counted.
 */
export const ReviewCycleSchema = z.strictObject({
  commit,
  at: timestamp,
  ...headless,
  result: z.enum(PASS_RESULTS),
  depth: z.enum(REVIEW_DEPTHS),
  /** False when no other family of models than the builder's could do it. */
  independent: z.boolean(),
  /** Lines added and removed, in the files the review filter keeps. */
  changedLines: z.int().nonnegative(),
  /** The added lines among them that hold a comment. A cycle recorded without the count still reads. */
  commentLines: z.int().nonnegative().optional(),
  verdicts: z.array(z.strictObject({ criterion: criterionId, verdict: z.enum(VERDICTS) })),
  findings: z.strictObject({
    major: count,
    minor: count,
    /** The major ones the builder answered with a fix, known once the next cycle runs. */
    fixed: count,
  }),
  /** The major findings the builder answered with a reason instead of a fix. */
  contested: z.array(z.strictObject({ finding: z.string().min(1), reason: z.string().min(1) })).default([]),
});

export type ReviewCycle = z.infer<typeof ReviewCycleSchema>;

/** One QA pass that gave a result: what running the item showed of each criterion. */
export const QaPassSchema = z.strictObject({
  commit,
  at: timestamp,
  ...headless,
  result: z.enum(PASS_RESULTS),
  verdicts: z.array(
    z.strictObject({
      criterion: criterionId,
      verdict: z.enum(VERDICTS),
      /** What the pass ran or saw, in a few words. */
      evidence: z.string().min(1).optional(),
    }),
  ),
});

export type QaPass = z.infer<typeof QaPassSchema>;

export const RunItemSchema = z.strictObject({
  item: itemId,
  outcome: z.enum(ITEM_OUTCOMES).optional(),
  startedAt: timestamp.optional(),
  endedAt: timestamp.optional(),
  /** How many times the project's checks failed again after a fix. */
  localFixRounds: count,
  /** How many times CI failed again after a fix. */
  ciFixRounds: count,
  /** How many review cycles gave a result. */
  reviewCycles: count,
  pullRequest: z.int().positive().optional(),
  blockedReason: z.string().min(1).optional(),
  checks: ChecksRunSchema.optional(),
  /** What CI last answered and for which commit, so that one failure isn't counted as two. */
  ci: z.strictObject({ commit, at: timestamp, result: z.enum(CI_RESULTS) }).optional(),
  /** Oldest first. */
  reviews: z.array(ReviewCycleSchema).default([]),
  /** Oldest first. The pass of a review cycle is the one on its commit. */
  qaPasses: z.array(QaPassSchema).default([]),
  steps: z.array(RunStepSchema).default([]),
  /** Oldest first. Only the last one can be open. */
  blocks: z.array(RunBlockSchema).default([]),
});

export type RunItem = z.infer<typeof RunItemSchema>;

/** One run: a plan's items built in dependency order. Runs without `endedAt` are still going. */
export const RunRecordSchema = z
  .strictObject({
    id: z.string().min(1),
    /** The spec ID of the plan being run. */
    plan: z.string().min(1),
    startedAt: timestamp,
    endedAt: timestamp.optional(),
    items: z.array(RunItemSchema).min(1, { error: "a run has at least one item" }),
  })
  .refine((run) => new Set(run.items.map((i) => i.item)).size === run.items.length, {
    error: "an item appears twice in the same run",
    path: ["items"],
  })
  .refine((run) => run.items.every((i) => i.outcome !== "blocked" || i.blockedReason), {
    error: "a blocked item needs a blockedReason",
    path: ["items"],
  })
  .refine((run) => run.items.every((i) => i.blocks.slice(0, -1).every((block) => block.to !== undefined)), {
    error: "only an item's last block can be open",
    path: ["items"],
  });

export type RunRecord = z.infer<typeof RunRecordSchema>;

export function isRunActive(run: RunRecord, item: string): boolean {
  const entry = run.items.find((i) => i.item === item);
  return run.endedAt === undefined && entry !== undefined && entry.startedAt !== undefined && !entry.outcome;
}

/** Whether the item's work started and waits on a person, to go on from where it stands. */
export function isRunStopped(run: RunRecord, item: string): boolean {
  const entry = run.items.find((i) => i.item === item);
  return run.endedAt === undefined && entry?.startedAt !== undefined && entry.outcome === "blocked";
}

/** What the tools reported spending on an item. Undefined when none reported anything, which isn't zero. */
export function spendOf(item: RunItem): number | undefined {
  const reported = item.steps.flatMap((step) => (step.costUsd === undefined ? [] : [step.costUsd]));
  return reported.length === 0 ? undefined : reported.reduce((sum, cost) => sum + cost, 0);
}

export const REPORT_KINDS = ["follow-up", "problem", "defect"] as const;
/**
 * - `follow-up`: work outside the item, such as a bug that was already there or a missing case.
 * - `problem`: a problem with Hum itself, such as a command that fails or guidance that turned out wrong.
 * - `defect`: a defect in an item that was already accepted.
 */
export type ReportKind = (typeof REPORT_KINDS)[number];

/**
 * What an agent or a person reports outside an item's own work. It's filed in the control room as a
 * candidate and only becomes planned work through a pull request on a plan, which then records the
 * item it became.
 */
export const DiscoveredWorkSchema = z
  .strictObject({
    kind: z.enum(REPORT_KINDS).default("follow-up"),
    title: z.string().min(1),
    description: z.string().min(1),
    /** The item whose work uncovered it, when it was found during one. */
    foundIn: itemId.optional(),
    /** The accepted item a defect is in. */
    defectIn: itemId.optional(),
    /** The run that filed it, or the account when no run did. */
    filedBy: z.string().min(1),
    status: z.enum(["candidate", "planned", "dismissed"]).default("candidate"),
    /** The plan item it became, once planned. */
    plannedAs: itemId.optional(),
  })
  .refine((work) => (work.status === "planned") === (work.plannedAs !== undefined), {
    error: "plannedAs is set exactly when the status is planned",
    path: ["plannedAs"],
  })
  .refine((work) => (work.kind === "defect") === (work.defectIn !== undefined), {
    error: "defectIn is set exactly when the kind is defect",
    path: ["defectIn"],
  });

export type DiscoveredWork = z.infer<typeof DiscoveredWorkSchema>;
