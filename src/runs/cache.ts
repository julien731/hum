// A copy of an item's run under `.git/hum/`, so a hook can answer without the network, and the mark
// each hook run leaves for its session. Nothing here is the record: deleting the folder loses nothing,
// and the next `hum item` command writes it again (M2/TD-7).

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Limits } from "../formats/config.js";
import { type RunItem, RunItemSchema } from "../model/records.js";
import { AGENT_TOOLS, type AgentTool } from "../model/roles.js";

const ITEM_BRANCH = /^hum\/([A-Z][A-Z0-9]*-\d+)$/;

export function branchOf(item: string): string {
  return `hum/${item}`;
}

/** The item a branch is for. Undefined for any branch that isn't an item's. */
export function itemOfBranch(branch: string | undefined): string | undefined {
  return branch === undefined ? undefined : ITEM_BRANCH.exec(branch)?.[1];
}

export interface CachedItem {
  /** The run's ID. */
  run: string;
  /** The project's limits, before any is granted again. */
  limits: Limits;
  item: RunItem;
}

const CachedItemSchema = z.object({
  run: z.string().min(1),
  limits: z.object({
    localFixRounds: z.number(),
    ciFixRounds: z.number(),
    reviewCycles: z.number(),
    hours: z.number(),
    spendUsd: z.number().optional(),
  }),
  item: RunItemSchema,
});

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

function writeJson(file: string, folder: string, value: unknown): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

const itemsIn = (dir: string) => join(dir, "items");
const sessionsIn = (dir: string) => join(dir, "sessions");

/** Undefined when there is no copy, or one this version of Hum can't read. */
export function readCachedItem(dir: string, id: string): CachedItem | undefined {
  const parsed = CachedItemSchema.safeParse(readJson(join(itemsIn(dir), `${id}.json`)));
  if (!parsed.success) return undefined;
  const { run, limits, item } = parsed.data;
  return { run, limits: { ...limits, spendUsd: limits.spendUsd }, item };
}

export function writeCachedItem(dir: string, cached: CachedItem): void {
  writeJson(join(itemsIn(dir), `${cached.item.item}.json`), itemsIn(dir), cached);
}

export function dropCachedItem(dir: string, id: string): void {
  rmSync(join(itemsIn(dir), `${id}.json`), { force: true });
}

/** What a hook learned about its session. */
export interface Mark {
  tool: AgentTool;
  /** Left out until the tool says it: Claude Code only does on a tool call. */
  model?: string | undefined;
}

const MarkSchema = z.object({ tool: z.enum(AGENT_TOOLS), model: z.string().min(1).optional() });

/** A session ID as a file name. Tools write IDs that are safe already; anything else is replaced. */
const markFile = (dir: string, session: string) =>
  join(sessionsIn(dir), `${session.replace(/[^A-Za-z0-9._-]/g, "_")}.json`);

export function readMark(dir: string, session: string): Mark | undefined {
  const parsed = MarkSchema.safeParse(readJson(markFile(dir, session)));
  return parsed.success ? parsed.data : undefined;
}

const MARK_LIFE_MS = 30 * 24 * 60 * 60 * 1000;

/** Leaves the session's mark, keeping the model an earlier hook run learned when this one didn't. */
export function writeMark(dir: string, session: string, mark: Mark): void {
  const before = readMark(dir, session);
  const model = mark.model ?? before?.model;
  if (before && before.tool === mark.tool && before.model === model) return;
  writeJson(markFile(dir, session), sessionsIn(dir), { tool: mark.tool, ...(model === undefined ? {} : { model }) });
}

/** Removes the marks of sessions that ended long ago. */
export function pruneMarks(dir: string, now: Date): void {
  if (!existsSync(sessionsIn(dir))) return;
  for (const name of readdirSync(sessionsIn(dir))) {
    const file = join(sessionsIn(dir), name);
    if (now.getTime() - statSync(file).mtimeMs > MARK_LIFE_MS) rmSync(file, { force: true });
  }
}
