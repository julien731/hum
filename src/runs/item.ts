// The part of an item's run that needs no agent: starting, resuming, counting, stopping and asking.
// Where the item stands is read each time from the control room and the code host, so a run started
// in one clone, or one agent tool, goes on in another (M2/BR-2).

import {
  escalationsOf,
  type FeatureContent,
  type ItemContent,
  isFeature,
  isItem,
  type RoomRecord,
  type RunReport,
  runReportsOf,
  type StoredStatus,
  statusOf,
} from "../control-room/contract.js";
import type { WorkItem } from "../model/documents.js";
import type { LimitKind, RunItem, RunRecord } from "../model/records.js";
import type { ApprovedPlan } from "../project/plans.js";
import type { Project } from "../project/project.js";
import { readWork, type Work } from "../scheduler/read.js";
import type { ScheduledItem } from "../scheduler/schedule.js";
import { reasonText } from "../scheduler/words.js";
import { renderBrief, renderStanding, structureFor } from "./brief.js";
import { allowanceOf, budgetLine, type CountedLimit, exhausted, leftOf, limitWords, usageOf } from "./budget.js";
import { branchOf, dropCachedItem, readMark, writeCachedItem } from "./cache.js";
import type { RunEnv } from "./env.js";
import {
  BUILD_ROLE,
  block,
  count,
  isUnderWay,
  itemOf,
  openBlock,
  openRun,
  type Pairing,
  resumeBuild,
  unblock,
  withItem,
} from "./record.js";
import { hooksWarning, sessionOf } from "./session.js";

/** What a step of an item's run answers. `budget` is the line that ends every `hum item` command. */
export interface StepResult {
  ok: boolean;
  out: string;
  err: string;
  budget: string | undefined;
}

export const refusal = (message: string, budget?: string): StepResult => ({
  ok: false,
  out: "",
  err: `${message}\n`,
  budget,
});

/** An item of an approved plan, with its records and the run that is building it, if one is. */
export interface OpenItem {
  project: Project;
  env: RunEnv;
  work: Work;
  feature: ApprovedPlan;
  item: WorkItem;
  scheduled: ScheduledItem;
  record: RoomRecord<ItemContent>;
  featureRecord: RoomRecord<FeatureContent>;
  report: RunReport | undefined;
}

async function openItem(
  project: Project,
  env: RunEnv,
  id: string,
): Promise<{ ok: true; item: OpenItem } | { ok: false; message: string }> {
  const work = await readWork(project);
  const feature = work.features.find((candidate) => candidate.plan.items.some((item) => item.id === id));
  const item = feature?.plan.items.find((candidate) => candidate.id === id);
  const scheduled = work.next.items.find((candidate) => candidate.id === id && candidate.feature === feature?.feature);
  if (!feature || !item || !scheduled) {
    const leftOut = work.next.leftOut.map((plan) => `\n  ${plan.feature}: ${plan.reason}`);
    const why = leftOut.length === 0 ? "" : `\nPlans left out, whose items can't start:${leftOut.join("")}`;
    return { ok: false, message: `There is no item ${id} in this project's approved plans.${why}` };
  }
  // The oldest record stands for the item and for the feature, as it does for sync.
  const records = work.state.records.filter(
    (record) => record.content.kind !== "discovered" && record.content.feature === feature.feature,
  );
  const record = records.filter(isItem).find((candidate) => candidate.content.item === id);
  const featureRecord = records.find(isFeature);
  if (!record || !featureRecord) {
    return { ok: false, message: `${id} has no record in the control room yet. Run \`hum sync\` first.` };
  }
  const report = runReportsOf([featureRecord])
    .filter(({ run }) => run.plan === feature.feature && isUnderWay(run, id))
    .at(-1);
  return { ok: true, item: { project, env, work, feature, item, scheduled, record, featureRecord, report } };
}

/** The tool and the model of the session the command runs in, as far as its hooks said. */
function pairingOf(env: RunEnv): Pairing {
  const session = sessionOf(env.variables());
  const dir = env.workspace().cacheDir();
  if (!session) return { tool: undefined, model: undefined };
  return { tool: session.tool, model: dir === undefined ? undefined : readMark(dir, session.id)?.model };
}

/** Set when the command runs in an agent session whose hooks left no mark: see `hooksWarning`. */
export function missingHooks(env: RunEnv): string | undefined {
  const session = sessionOf(env.variables());
  if (!session) return undefined;
  const dir = env.workspace().cacheDir();
  const marked = dir !== undefined && readMark(dir, session.id) !== undefined;
  return marked ? undefined : hooksWarning(session.tool);
}

/**
 * Refreshes the copy the hooks read. Where the git folder can't be written, as in a sandbox, the
 * command goes on without: the copy is never the record.
 */
function remember(open: OpenItem, run: RunRecord, item: RunItem): void {
  const dir = open.env.workspace().cacheDir();
  if (dir === undefined) return;
  try {
    writeCachedItem(dir, { run: run.id, limits: open.project.config.limits, item });
  } catch {}
}

/**
 * Refuses any step of an accepted item, and removes the copy the hooks read: nothing ends a run when
 * its pull request is merged, and the hooks would go on counting its time on the item's branch.
 */
function accepted(open: OpenItem): StepResult | undefined {
  if (open.scheduled.state !== "accepted") return undefined;
  const { id } = open.item;
  const dir = open.env.workspace().cacheDir();
  try {
    if (dir !== undefined) dropCachedItem(dir, id);
  } catch {}
  const pull = open.work.pullRequests.get(id);
  return refusal(`${id} is accepted: its pull request #${pull?.number} is merged. There is nothing left to build.`);
}

/** Stores the run as it now stands: in its one report, and in the copy the hooks read. */
export async function save(open: OpenItem, run: RunRecord, item: RunItem): Promise<void> {
  await open.project.room.postRunReport(open.featureRecord.ref, withItem(run, item), open.report?.ref);
  remember(open, run, item);
}

export function budgetOf(open: OpenItem, item: RunItem, now: Date): string {
  const { limits } = open.project.config;
  return budgetLine(item.item, usageOf(item, now), allowanceOf(item, limits));
}

function brief(open: OpenItem): string {
  const { feature, item, project, env } = open;
  return renderBrief({
    feature: feature.feature,
    plan: feature.plan,
    planText: feature.planText,
    item,
    limits: project.config.limits,
    structure: structureFor(project.config.structure, BUILD_ROLE, pairingOf(env)),
  });
}

/** Puts the checkout on the item's branch, and says so when it moved. */
function checkout(open: OpenItem): string[] {
  const branch = branchOf(open.item.id);
  const from = open.env.workspace().branch();
  const moved = open.env.workspace().switchTo(branch);
  if (moved === "created") return [`Created the branch ${branch}${from === undefined ? "" : ` from ${from}`}.`];
  return moved === "switched" ? [`Switched to the branch ${branch}.`] : [];
}

/** Stops the item until a person answers: a question, the blocked status with its reason, and the record. */
async function stop(
  open: OpenItem,
  run: RunRecord,
  item: RunItem,
  why: { reason: string; question: string; limit: LimitKind | undefined },
  now: Date,
): Promise<RunItem> {
  const { room } = open.project;
  const asked = escalationsOf(open.record).length;
  await room.postEscalation(open.record.ref, { id: `q${asked + 1}`, question: why.question });
  await room.setStatus(open.record.ref, { status: "blocked", reason: why.reason });
  const blocked = block(item, why.reason, why.limit, now);
  await save(open, run, blocked);
  return blocked;
}

/**
 * Blocks an item that reached a limit, and answers the step that would have passed it. `out` is what
 * the step found before it stopped.
 */
export async function stopOnLimit(
  open: OpenItem,
  run: RunRecord,
  item: RunItem,
  limit: LimitKind,
  now: Date,
  out = "",
): Promise<StepResult> {
  const { id } = open.item;
  const words = limitWords(limit, allowanceOf(item, open.project.config.limits));
  const blocked = await stop(
    open,
    run,
    item,
    {
      reason: `It reached its limit of ${words}.`,
      question: `${id} reached its limit of ${words} and stopped. What should it do next? An answer here lets it go on, with that limit granted once more.`,
      limit,
    },
    now,
  );
  return {
    ...refusal(
      `${id} reached its limit of ${words}. It is blocked, and a question is posted on its record for a person. \`hum item start ${id}\` shows the answer once it is there.`,
      budgetOf(open, blocked, now),
    ),
    out,
  };
}

function notReady(open: OpenItem): string {
  const { id } = open.item;
  const blocked = open.work.next.blocked.find(
    (candidate) => candidate.id === id && candidate.feature === open.feature.feature,
  );
  if (blocked) return [`${id} can't start:`, ...blocked.reasons.map((each) => `  ${reasonText(each)}`)].join("\n");
  const pull = open.work.pullRequests.get(id);
  const where = pull === undefined ? "" : `: its pull request #${pull.number} is open`;
  return `${id} is already under way${where}, and Hum has no run recorded for it.`;
}

async function begin(open: OpenItem, now: Date): Promise<StepResult> {
  const { project, env, feature, record } = open;
  const { id } = open.item;
  const ready = open.work.next.ready.some((candidate) => candidate.id === id && candidate.feature === feature.feature);
  if (!ready) return refusal(notReady(open));

  let moved: string[];
  try {
    moved = checkout(open);
  } catch (error) {
    return refusal(`${id} wasn't started: git couldn't switch to ${branchOf(id)}.\n${(error as Error).message}`);
  }
  const run = openRun(feature.feature, id, pairingOf(env), now);
  const item = itemOf(run, id);
  await project.room.setStatus(record.ref, { status: "in-progress" });
  await save(open, run, item);
  return {
    ok: true,
    out: [brief(open), ...moved, `${id} is started: run ${run.id}.`, ""].join("\n"),
    err: "",
    budget: budgetOf(open, item, now),
  };
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: scores above the limit of 15
async function resume(open: OpenItem, report: RunReport, now: Date): Promise<StepResult> {
  const { project, env, record } = open;
  const { room } = project;
  const { id } = open.item;
  const { run } = report;
  const recorded = itemOf(run, id);
  const pull = open.work.pullRequests.get(id);
  const status = statusOf(record);
  const questions = escalationsOf(record);
  const asked = questions.filter((question) => !question.closed);
  const standing = (item: RunItem) => renderStanding({ run, item, pullRequest: pull, questions });

  if (status?.status === "blocked" && !asked.some((question) => question.answers.length > 0)) {
    const why =
      status.reason === undefined
        ? `${id} is blocked by ${status.by}, with no reason given.`
        : `${id} is blocked: ${status.reason}`;
    const waits =
      asked.length > 0
        ? "It waits on an answer to the question on its record, from someone this project trusts."
        : "No question is open on its record: whoever blocked it lifts the block in the control room.";
    remember(open, run, recorded);
    return {
      ok: false,
      out: [brief(open), standing(recorded)].join("\n"),
      err: `${why} ${waits}\n`,
      budget: budgetOf(open, recorded, now),
    };
  }

  const lifted = status?.status === "blocked" || openBlock(recorded) !== undefined;
  let item = lifted ? unblock(recorded, now) : recorded;
  const limit = exhausted(usageOf(item, now), allowanceOf(item, project.config.limits));

  // The switch comes before any write: were the question closed and the switch then refused, the
  // block would stay on with nothing left to answer.
  let moved: string[] = [];
  if (!limit) {
    try {
      moved = checkout(open);
    } catch (error) {
      return refusal(
        `git couldn't switch to ${branchOf(id)}.\n${(error as Error).message}`,
        budgetOf(open, recorded, now),
      );
    }
  }

  const notes: string[] = [];
  if (lifted) {
    for (const question of asked) await room.closeEscalation(record.ref, question.ref);
    notes.push(
      status?.status === "blocked"
        ? "The block is lifted: the question on its record is answered."
        : "The block was lifted in the control room.",
    );
  }
  if (limit) return stopOnLimit(open, run, item, limit, now);
  notes.push(...moved);

  item = resumeBuild(item, pairingOf(env), now);
  const wanted: StoredStatus = { status: pull?.state === "ready" ? "in-review" : "in-progress" };
  if (status?.status !== wanted.status) await room.setStatus(record.ref, wanted);
  if (item === recorded) remember(open, run, item);
  else await save(open, run, item);
  return {
    ok: true,
    out: [brief(open), standing(item), ...notes, ...(notes.length > 0 ? [""] : [])].join("\n"),
    err: "",
    budget: budgetOf(open, item, now),
  };
}

/**
 * Starts an item the scheduler says is ready, or carries on with one that is started. Either way it
 * prints what a session needs to work on it.
 */
export async function startItem(project: Project, env: RunEnv, id: string): Promise<StepResult> {
  const opened = await openItem(project, env, id);
  if (!opened.ok) return refusal(opened.message);
  const open = opened.item;
  const done = accepted(open);
  if (done) return done;
  return open.report ? resume(open, open.report, env.now()) : begin(open, env.now());
}

const NO_RUN = (id: string) => `${id} has no run under way. Start it with \`hum item start ${id}\`.`;

/** An item with its run, or why a step can't go on: it isn't started, or it waits on a person. */
export async function underWay(
  project: Project,
  env: RunEnv,
  id: string,
): Promise<{ ok: true; open: OpenItem; run: RunRecord; item: RunItem } | { ok: false; result: StepResult }> {
  const opened = await openItem(project, env, id);
  if (!opened.ok) return { ok: false, result: refusal(opened.message) };
  const open = opened.item;
  const done = accepted(open);
  if (done) return { ok: false, result: done };
  if (!open.report) return { ok: false, result: refusal(NO_RUN(id)) };
  const { run } = open.report;
  const item = itemOf(run, id);
  if (openBlock(item)) {
    remember(open, run, item);
    return {
      ok: false,
      result: refusal(
        `${id} is already blocked: ${item.blockedReason ?? ""} \`hum item start ${id}\` shows the answer once someone this project trusts has given one.`,
        budgetOf(open, item, env.now()),
      ),
    };
  }
  return { ok: true, open, run, item };
}

/** Stops an item to ask a person. The run goes on once someone trusted has answered. */
export async function blockItem(
  project: Project,
  env: RunEnv,
  id: string,
  why: { reason: string; question?: string | undefined },
): Promise<StepResult> {
  const found = await underWay(project, env, id);
  if (!found.ok) return found.result;
  const { open, run, item } = found;
  const now = env.now();
  // A limit that ran out is recorded with the block, so that the answer grants it again.
  const limit = exhausted(usageOf(item, now), allowanceOf(item, project.config.limits));
  const blocked = await stop(open, run, item, { reason: why.reason, question: why.question ?? why.reason, limit }, now);
  return {
    ok: true,
    out: `${id} is blocked: ${why.reason}\nA question is posted on its record. Once someone this project trusts has answered, \`hum item start ${id}\` shows the answer and the run goes on.\n`,
    err: "",
    budget: budgetOf(open, blocked, now),
  };
}

/**
 * Counts a fix round or a review cycle before the step that uses it. At a limit nothing is counted:
 * the step is refused, the item is blocked with the reason and a person is asked (M2/BR-8).
 */
export async function countAgainstLimit(
  project: Project,
  env: RunEnv,
  id: string,
  kind: CountedLimit,
): Promise<StepResult> {
  const found = await underWay(project, env, id);
  if (!found.ok) return found.result;
  const { open, run, item } = found;
  const now = env.now();
  const usage = usageOf(item, now);
  const allowance = allowanceOf(item, project.config.limits);
  const reached = exhausted(usage, allowance) ?? (leftOf(kind, usage, allowance) === 0 ? kind : undefined);
  if (reached) return stopOnLimit(open, run, item, reached, now);
  const counted = count(item, kind);
  await save(open, run, counted);
  return { ok: true, out: "", err: "", budget: budgetOf(open, counted, now) };
}

/** The budget line of an item's run, from the record itself. Refreshes the copy the hooks read. */
export async function readBudget(project: Project, env: RunEnv, id: string): Promise<StepResult> {
  const opened = await openItem(project, env, id);
  if (!opened.ok) return refusal(opened.message);
  const open = opened.item;
  const done = accepted(open);
  if (done) return done;
  if (!open.report) return refusal(NO_RUN(id));
  const item = itemOf(open.report.run, id);
  remember(open, open.report.run, item);
  return { ok: true, out: "", err: "", budget: budgetOf(open, item, env.now()) };
}
