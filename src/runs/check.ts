// `hum item check`: the project's own checks, then the guard on tests and the comment check, on the
// commit the checkout is on. What passes here is what `hum item push` will push (M2/TD-6).

import { relative, resolve } from "node:path";
import type { Comparison } from "../checks/comparison.js";
import { describeOwnCheck, type OwnSettings, runOwnChecks } from "../checks/own.js";
import { deviationsIn } from "../formats/evidence.js";
import { type ChecksRun, checksPassed, type RunItem, type RunRecord } from "../model/records.js";
import type { Project } from "../project/project.js";
import { allowanceOf, exhausted, leftOf, usageOf } from "./budget.js";
import { branchOf } from "./cache.js";
import type { RunEnv } from "./env.js";
import { budgetOf, type OpenItem, refusal, type StepResult, save, stopOnLimit, underWay } from "./item.js";
import { count, stamp } from "./record.js";
import type { CommandResult } from "./workspace.js";

const HOUR = 3_600_000;
/** How much of a failing command's output is shown: its end, where the failure is. */
const SHOWN_LINES = 60;

export const short = (commit: string) => commit.slice(0, 9);

/** Evidence a command was pointed at. */
export interface GivenEvidence {
  /** As it was written on the command line. `-` for the standard input. */
  file: string;
  text: string;
}

export function readGiven(env: RunEnv, file: string | undefined): GivenEvidence | undefined | { unreadable: string } {
  if (file === undefined) return undefined;
  try {
    return { file, text: env.read(file) };
  } catch {
    return { unreadable: file === "-" ? "Nothing could be read from the standard input." : `${file} can't be read.` };
  }
}

/** The commit an item's checkout is on, or why a step that needs the item's own branch can't go on. */
export function headOf(open: OpenItem): { ok: true; head: string } | { ok: false; message: string } {
  const { id } = open.item;
  const workspace = open.env.workspace();
  const on = workspace.branch();
  if (on !== branchOf(id)) {
    const where = on === undefined ? "isn't on a branch" : `is on the branch ${on}`;
    return {
      ok: false,
      message: `This checkout ${where}, and ${id} is built on ${branchOf(id)}. \`hum item start ${id}\` switches to it.`,
    };
  }
  const head = workspace.head();
  if (head === undefined) return { ok: false, message: `${branchOf(id)} has no commit yet.` };
  return { ok: true, head };
}

/** The item's branch against where it left the default branch. */
export async function compare(
  open: OpenItem,
): Promise<{ ok: true; comparison: Comparison } | { ok: false; message: string }> {
  const base = await open.project.codeHost.defaultBranch();
  if (base === undefined) return { ok: false, message: "The repository has no default branch to compare with." };
  try {
    return { ok: true, comparison: open.env.workspace().compare(base) };
  } catch (error) {
    return {
      ok: false,
      message: `Hum couldn't compare ${branchOf(open.item.id)} with ${base}.\n${(error as Error).message}`,
    };
  }
}

export function ownSettings(open: OpenItem): OwnSettings {
  const { checks } = open.project.config;
  return {
    tests: checks.tests,
    comments: checks.comments,
    itemIds: open.work.features.flatMap((feature) => feature.plan.items.map((item) => item.id)),
  };
}

const ESCAPES = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "g");

function ending(result: CommandResult): string[] {
  const lines = result.output.replace(ESCAPES, "").replace(/\r\n?/g, "\n").trimEnd().split("\n");
  const shown = lines.slice(-SHOWN_LINES);
  return [
    ...(lines.length > shown.length ? [`  … ${lines.length - shown.length} lines before these`] : []),
    ...shown.map((line) => `  ${line}`),
  ];
}

/** The first files of a list, one to a line, and how many more there are. */
function listed(paths: readonly string[]): string[] {
  const shown = paths.slice(0, 10).map((path) => `  ${path}`);
  return paths.length > shown.length ? [...shown, `  and ${paths.length - shown.length} more`] : shown;
}

/** Why the check commands didn't run on `head` after all, or undefined when they left the checkout alone. */
function movedBy(open: OpenItem, head: string, changed: readonly string[]): string | undefined {
  const placed = headOf(open);
  const again =
    "Nothing is recorded. Make the command leave the checkout as it finds it, or commit what it changes, then run the checks again.";
  if (!placed.ok || placed.head !== head) {
    return `A check command moved the checkout off ${short(head)}, so the checks didn't run on that commit.\n${again}`;
  }
  if (changed.length === 0) return undefined;
  return [
    `The check commands changed these files, so they didn't run on ${short(head)} as it was committed:`,
    ...changed,
    again,
  ].join("\n");
}

/**
 * The project's files with changes that aren't committed, less the evidence file a command was
 * given. A file the commit holds is one the checks read, whatever it is passed as, so only a file
 * the commit doesn't hold is left out.
 */
export function looseFiles(open: OpenItem, given: GivenEvidence | undefined): string[] {
  const workspace = open.env.workspace();
  const all = workspace.uncommitted();
  if (given === undefined || given.file === "-") return all;
  const { root } = open.project;
  const evidence = relative(root, resolve(root, given.file)).split("\\").join("/");
  return all.filter((path) => path !== evidence || workspace.committed(path));
}

/** What the checks answered, as it is recorded and as it is printed. */
interface Tally {
  results: ChecksRun["results"];
  marks: string[];
  failures: string[];
}

/** Runs the project's own check commands, each within the run time the item has left. */
async function runCommands(open: OpenItem, item: RunItem, tally: Tally): Promise<void> {
  const { env, project } = open;
  const { limits, checks: settings } = project.config;
  for (const command of settings.commands) {
    const left = allowanceOf(item, limits).hours * HOUR - usageOf(item, env.now()).elapsedMs;
    const result = await env.workspace().run(command.run, Math.max(left, 1000));
    tally.results.push({ name: command.name, passed: result.passed });
    tally.marks.push(`  ${result.passed ? "✓" : "✗"} ${command.name} (${command.run})`);
    if (result.passed) continue;
    const why = result.timedOut ? ", stopped when the item's run time ran out" : "";
    tally.failures.push("", `${command.name} failed (${command.run})${why}. It ended with:`, ...ending(result));
  }
  if (settings.commands.length === 0) {
    tally.marks.push("  No check command is set under `checks` in hum/config.yaml.");
  }
}

function runOwn(open: OpenItem, comparison: Comparison, deviations: string, tally: Tally): void {
  for (const check of runOwnChecks(comparison, ownSettings(open), deviations)) {
    const passed = check.findings.length === 0;
    const explained = check.explained === 0 ? "" : ` (${check.explained} explained in the evidence)`;
    tally.results.push({ name: check.name, passed });
    tally.marks.push(`  ${passed ? "✓" : "✗"} ${check.name}${explained}`);
    if (!passed) tally.failures.push("", ...describeOwnCheck(check));
  }
}

/** The commit to check and what it changes, or why the checkout can't be checked as it is. */
async function ready(
  open: OpenItem,
  loose: () => string[],
): Promise<{ ok: true; head: string; comparison: Comparison } | { ok: false; message: string }> {
  const placed = headOf(open);
  if (!placed.ok) return placed;
  const dirty = loose();
  if (dirty.length > 0) {
    const message = [
      "These files have changes that aren't committed:",
      ...dirty,
      "Commit them first, or remove them: the checks run on what a push would send. The evidence file passed with --evidence is left out, unless the commit holds a file at its path.",
    ].join("\n");
    return { ok: false, message };
  }
  const compared = await compare(open);
  return compared.ok ? { ok: true, head: placed.head, comparison: compared.comparison } : compared;
}

/**
 * Records a run of the checks that failed. One that fails after a fix to a run that failed counts
 * as a local fix round, and stops the item at the limit (M2/BR-8).
 */
async function recordFailure(
  open: OpenItem,
  run: RunRecord,
  checked: RunItem,
  before: ChecksRun | undefined,
  report: string,
  now: Date,
): Promise<StepResult> {
  const checks = checked.checks as ChecksRun;
  const usage = usageOf(checked, now);
  const allowance = allowanceOf(checked, open.project.config.limits);
  const afterFix = before !== undefined && !checksPassed(before) && before.commit !== checks.commit;
  const reached =
    exhausted(usage, allowance) ??
    (afterFix && leftOf("local-fix-rounds", usage, allowance) === 0 ? "local-fix-rounds" : undefined);
  if (reached) return stopOnLimit(open, run, checked, reached, now, report);
  const item = afterFix ? count(checked, "local-fix-rounds") : checked;
  await save(open, run, item);
  const failed = checks.results.filter((result) => !result.passed).length;
  const counted = afterFix ? " They failed after a fix, which counts as a local fix round." : "";
  return {
    ok: false,
    out: report,
    err: `${failed} of ${checks.results.length} checks failed on ${short(checks.commit)}.${counted}\n`,
    budget: budgetOf(open, item, now),
  };
}

/** Runs every check on the commit the checkout is on and records the answer. */
export async function checkItem(project: Project, env: RunEnv, id: string, given?: GivenEvidence): Promise<StepResult> {
  const found = await underWay(project, env, id);
  if (!found.ok) return found.result;
  const { open, run } = found;
  const started = env.now();
  const spent = exhausted(usageOf(found.item, started), allowanceOf(found.item, project.config.limits));
  if (spent) return stopOnLimit(open, run, found.item, spent, started);
  const refused = (message: string) => refusal(message, budgetOf(open, found.item, started));

  const loose = () => listed(looseFiles(open, given));
  const checkout = await ready(open, loose);
  if (!checkout.ok) return refused(checkout.message);
  const { head } = checkout;
  const deviations = deviationsIn(given?.text ?? open.work.pullRequests.get(id)?.description ?? "") ?? "";

  const tally: Tally = { results: [], marks: [], failures: [] };
  await runCommands(open, found.item, tally);
  // A command that passed after it changed the files it tests, or moved the checkout, says nothing
  // of the commit: a pass is only recorded for a checkout the commands left as they found it.
  const moved = tally.failures.length === 0 ? movedBy(open, head, loose()) : undefined;
  if (moved !== undefined) return refused(moved);
  runOwn(open, checkout.comparison, deviations, tally);

  const now = env.now();
  const checks: ChecksRun = { commit: head, at: stamp(now), results: tally.results };
  const item: RunItem = { ...found.item, checks };
  const report = [`Checks for ${id} on ${short(head)}:`, ...tally.marks, ...tally.failures, ""].join("\n");
  if (!checksPassed(checks)) return recordFailure(open, run, item, found.item.checks, report, now);
  await save(open, run, item);
  return {
    ok: true,
    out: `${report}\nEvery check passed. \`hum item push ${id}\` pushes this commit.\n`,
    err: "",
    budget: budgetOf(open, item, now),
  };
}
