// Records Hum keeps in the control room: run records and discovered work. They're stored as JSON by
// the adapters (M1-3, M1-4); these schemas are the single definition of their shape (TD-7).

import { z } from "zod";
import { AGENT_TOOLS, ROLES } from "./roles.js";

const itemId = z.string().regex(/^[A-Z][A-Z0-9]*-\d+$/, { error: "expected an item ID such as M1-2" });
const timestamp = z.iso.datetime({ offset: true, error: "expected an ISO 8601 date and time" });

export const ITEM_OUTCOMES = ["built", "blocked", "failed", "skipped"] as const;

export const RunItemSchema = z.strictObject({
  item: itemId,
  outcome: z.enum(ITEM_OUTCOMES).optional(),
  startedAt: timestamp.optional(),
  endedAt: timestamp.optional(),
  /** How many times review sent the item back for fixes. */
  reviewCycles: z.int().nonnegative().default(0),
  costUsd: z.number().nonnegative().optional(),
  pullRequest: z.int().positive().optional(),
  blockedReason: z.string().min(1).optional(),
  /**
   * Which model did each step, such as building or reviewing the item. Kept even when pull requests
   * leave out the AI disclosure, so results can be compared across models.
   */
  models: z
    .array(
      z.strictObject({
        step: z.string().min(1),
        role: z.enum(ROLES),
        tool: z.enum(AGENT_TOOLS),
        model: z.string().min(1),
      }),
    )
    .default([]),
});

/** One run: a plan's items built in dependency order. Runs without `endedAt` are still going. */
export const RunRecordSchema = z
  .strictObject({
    id: z.string().min(1),
    /** The spec ID of the plan being run. */
    plan: z.string().min(1),
    startedAt: timestamp,
    endedAt: timestamp.optional(),
    items: z.array(RunItemSchema).min(1, { error: "a run has at least one item" }),
    costUsd: z.number().nonnegative().optional(),
  })
  .refine((run) => new Set(run.items.map((i) => i.item)).size === run.items.length, {
    error: "an item appears twice in the same run",
    path: ["items"],
  })
  .refine((run) => run.items.every((i) => i.outcome !== "blocked" || i.blockedReason), {
    error: "a blocked item needs a blockedReason",
    path: ["items"],
  });

export type RunRecord = z.infer<typeof RunRecordSchema>;

export function isRunActive(run: RunRecord, item: string): boolean {
  const entry = run.items.find((i) => i.item === item);
  return run.endedAt === undefined && entry !== undefined && entry.startedAt !== undefined && !entry.outcome;
}

/**
 * Work an agent found outside its own item (BR-9): a bug that was already there, a missing case, a
 * refactor. It's filed in the control room as a candidate and only becomes planned work through a
 * pull request on a plan, which then records the item it became.
 */
export const DiscoveredWorkSchema = z
  .strictObject({
    title: z.string().min(1),
    description: z.string().min(1),
    /** The item whose work uncovered it. */
    foundIn: itemId,
    /** The run or agent that filed it. */
    filedBy: z.string().min(1),
    status: z.enum(["candidate", "planned", "dismissed"]).default("candidate"),
    /** The plan item it became, once planned. */
    plannedAs: itemId.optional(),
  })
  .refine((work) => (work.status === "planned") === (work.plannedAs !== undefined), {
    error: "plannedAs is set exactly when the status is planned",
    path: ["plannedAs"],
  });

export type DiscoveredWork = z.infer<typeof DiscoveredWorkSchema>;
