// `hum item push`: sends the commit whose checks passed to the item's branch, opens or updates its
// draft pull request with the evidence, and waits for CI (M2/TD-6).

import { describeOwnCheck, runOwnChecks } from "../checks/own.js";
import { alwaysShown } from "../checks/shown.js";
import type { Ci } from "../code-host/contract.js";
import { renderEvidence, updateEvidence } from "../formats/evidence.js";
import { checksPassed, type RunItem, type RunRecord } from "../model/records.js";
import type { Project } from "../project/project.js";
import { allowanceOf, exhausted, leftOf, usageOf } from "./budget.js";
import { branchOf } from "./cache.js";
import { compare, type GivenEvidence, headOf, isFile, ownSettings, short } from "./check.js";
import type { RunEnv } from "./env.js";
import { checkLines, composeEvidence, disclosure, EVIDENCE_SHAPE, readBuilderEvidence } from "./evidence.js";
import { budgetOf, type OpenItem, refusal, type StepResult, save, stopOnLimit, underWay } from "./item.js";
import { count, stamp } from "./record.js";

const SECOND = 1000;
const HOUR = 3600 * SECOND;
const POLL_MS = 10 * SECOND;
/**
 * How long a commit may stay without any check before Hum takes the project to have no CI. CI
 * that is there reports within seconds of a push.
 */
export const CI_GRACE_MS = 60 * SECOND;
/** Short enough to end before an agent tool gives up on the command. */
export const DEFAULT_WAIT_MS = 90 * SECOND;

const indent = (text: string) =>
  text
    .split("\n")
    .map((line) => (line === "" ? "" : `  ${line}`))
    .join("\n");

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface PushOptions {
  evidence?: GivenEvidence | undefined;
  /** How long to wait for CI before answering that it is still running. */
  waitMs?: number | undefined;
}

/** Asks until CI has an answer, or the wait is over. An `absent` after the grace period is an answer. */
async function awaitCi(project: Project, env: RunEnv, commit: string, waitMs: number): Promise<CiAnswer> {
  const started = env.now().getTime();
  for (;;) {
    const ci = await project.codeHost.ci(commit);
    const waited = env.now().getTime() - started;
    if (ci.state === "passing" || ci.state === "failing") return { ...ci, settled: true };
    if (ci.state === "absent" && waited >= CI_GRACE_MS) return { ...ci, settled: true };
    if (waited + POLL_MS > waitMs) return { ...ci, settled: false };
    await env.wait(POLL_MS);
  }
}

type Refused = { ok: false; message: string };
const no = (message: string): Refused => ({ ok: false, message });

/** The evidence a push carries as the builder wrote it: what it was given, or the pull request's. */
function writtenEvidence(open: OpenItem, item: RunItem, head: string, given: GivenEvidence | undefined) {
  const { id } = open.item;
  const branch = branchOf(id);
  const checks = item.checks;
  if (checks === undefined || checks.commit !== head || !checksPassed(checks)) {
    return no(
      `The checks haven't passed on ${short(head)}, the commit this checkout is on. Run \`hum item check ${id}\` first.`,
    );
  }
  const pull = open.work.pullRequests.get(id);
  if (pull !== undefined && pull.branch !== branch) {
    return no(
      `${id}'s pull request #${pull.number} comes from the branch ${pull.branch}, and Hum pushes ${id} to ${branch}. Close that pull request, or bring its work to ${branch}.`,
    );
  }
  const written = given?.text ?? pull?.description;
  if (written === undefined) {
    return no(
      [
        `${id} has no pull request yet, and its first push carries its evidence:`,
        `  hum item push ${id} --evidence <file>`,
        "The file holds these sections:",
        "",
        indent(EVIDENCE_SHAPE),
      ].join("\n"),
    );
  }
  const read = readBuilderEvidence(written, open.item);
  if (read.ok) return { ok: true as const, builder: read.evidence, checks, pull };
  const from =
    given === undefined
      ? `The description of pull request #${pull?.number} can't be used as ${id}'s evidence. Pass it again with --evidence <file>.`
      : `The evidence isn't complete.`;
  return no([from, ...read.problems.map((problem) => `  ${problem}`)].join("\n"));
}

/** The pull request's description: the builder's evidence with what Hum knows for itself. */
async function describe(
  open: OpenItem,
  item: RunItem,
  head: string,
  given: GivenEvidence | undefined,
): Promise<{ ok: true; description: string } | Refused> {
  const { config } = open.project;
  const written = writtenEvidence(open, item, head, given);
  if (!written.ok) return written;
  const { builder, checks, pull } = written;
  const compared = await compare(open);
  if (!compared.ok) return compared;
  const unexplained = runOwnChecks(compared.comparison, ownSettings(open), builder.deviations).flatMap(
    describeOwnCheck,
  );
  if (unexplained.length > 0) {
    return no(["The evidence to push doesn't explain what the checks found.", ...unexplained].join("\n"));
  }
  const evidence = composeEvidence({
    item: open.item.id,
    builder,
    commit: head,
    checks: checkLines(checks, { commands: config.checks.commands.length, comments: config.checks.comments }),
    alwaysShown: alwaysShown(compared.comparison, config.sensitivePaths),
    disclosure: config.aiDisclosure ? disclosure(item) : undefined,
  });
  const description = pull === undefined ? renderEvidence(evidence) : updateEvidence(pull.description, evidence);
  return { ok: true, description };
}

/**
 * Pushes the item's branch, then opens its draft pull request or updates its description. `notes`
 * gains what was done, for the person or the agent to read.
 */
async function send(
  open: OpenItem,
  head: string,
  description: string,
  notes: string[],
): Promise<{ ok: true; number: number } | Refused> {
  const { id } = open.item;
  const { codeHost } = open.project;
  const branch = branchOf(id);
  const pull = open.work.pullRequests.get(id);
  try {
    open.env.workspace().push(branch);
  } catch (error) {
    return no(`git couldn't push ${branch}.\n${(error as Error).message}`);
  }
  notes.push(`Pushed ${short(head)} to ${branch}.`);
  try {
    if (pull === undefined) {
      const title = `${id}: ${open.item.title}`;
      const number = await codeHost.openPullRequest({ branch, title, description, draft: true });
      notes.push(`Opened the draft pull request #${number}.`);
      return { ok: true, number };
    }
    if (description !== pull.description) {
      await codeHost.updateDescription(pull.number, description);
      notes.push(`Updated the evidence of pull request #${pull.number}.`);
    }
    return { ok: true, number: pull.number };
  } catch (error) {
    return no(
      `${notes.join("\n")}\nThe code host refused the pull request: ${(error as Error).message}\nRun \`hum item push ${id}\` again once that is sorted out.`,
    );
  }
}

type CiAnswer = Ci & { settled: boolean };

/** What to say of CI that has no answer yet. */
function stillWaiting(id: string, head: string, ci: CiAnswer): string {
  const finished = ci.checks.filter((check) => check.state !== "running").length;
  const where =
    ci.state === "absent"
      ? `No CI has reported on ${short(head)} yet.`
      : `CI is still running on ${short(head)}: ${finished} of ${plural(ci.checks.length, "check")} finished.`;
  return `${where} Run \`hum item push ${id}\` again to go on waiting: it pushes nothing new.\n`;
}

function failureReport(notes: readonly string[], head: string, ci: CiAnswer): string {
  const failed = ci.checks.filter((check) => check.state === "failing");
  const others = ci.checks.length - failed.length;
  return [
    ...notes,
    "",
    `CI failed on ${short(head)}:`,
    ...failed.flatMap((check) => [
      `  ✗ ${check.name}${check.summary === undefined ? "" : `: ${check.summary}`}`,
      ...(check.url === undefined ? [] : [`    ${check.url}`]),
    ]),
    ...(others > 0 ? [`  ${plural(others, "other check")} passed.`] : []),
    "",
  ].join("\n");
}

/**
 * Records CI's failure on `head`. One that follows a fix to a failure counts as a CI fix round, and
 * stops the item at the limit (M2/BR-8).
 */
async function recordCiFailure(
  open: OpenItem,
  run: RunRecord,
  failing: RunItem,
  before: RunItem["ci"],
  report: string,
  ci: CiAnswer,
  now: Date,
): Promise<StepResult> {
  const head = failing.ci?.commit ?? "";
  const usage = usageOf(failing, now);
  const allowance = allowanceOf(failing, open.project.config.limits);
  const afterFix = before?.result === "failing" && before.commit !== head;
  const reached =
    exhausted(usage, allowance) ??
    (afterFix && leftOf("ci-fix-rounds", usage, allowance) === 0 ? "ci-fix-rounds" : undefined);
  if (reached) return stopOnLimit(open, run, failing, reached, now, report);
  const item = afterFix ? count(failing, "ci-fix-rounds") : failing;
  await save(open, run, item);
  const failed = ci.checks.filter((check) => check.state === "failing");
  const counted = afterFix ? " It failed after a fix, which counts as a CI fix round." : "";
  return {
    ok: false,
    out: report,
    err: `CI failed on ${short(head)}: ${failed.map((check) => check.name).join(", ")}.${counted}\n`,
    budget: budgetOf(open, item, now),
  };
}

/** Records what CI answered on `head` and says it. */
async function settle(
  open: OpenItem,
  run: RunRecord,
  pushed: RunItem,
  head: string,
  ci: CiAnswer,
  notes: string[],
): Promise<StepResult> {
  const { id } = open.item;
  const now = open.env.now();
  if (!ci.settled) {
    return {
      ok: false,
      out: `${notes.join("\n")}\n`,
      err: stillWaiting(id, head, ci),
      budget: budgetOf(open, pushed, now),
    };
  }
  const result = ci.state === "running" ? "failing" : ci.state;
  const item: RunItem = { ...pushed, ci: { commit: head, at: stamp(now), result } };
  if (result === "failing") {
    return recordCiFailure(open, run, item, pushed.ci, failureReport(notes, head, ci), ci, now);
  }
  await save(open, run, item);
  notes.push(
    result === "absent"
      ? `No CI reported on ${short(head)} within a minute of the push: this project has none, and this step passes without it.`
      : `CI passed on ${short(head)}: ${plural(ci.checks.length, "check")}.`,
    `${id}'s draft pull request #${item.pullRequest} is ready for its review.`,
  );
  return { ok: true, out: `${notes.join("\n")}\n`, err: "", budget: budgetOf(open, item, now) };
}

export async function pushItem(
  project: Project,
  env: RunEnv,
  id: string,
  options: PushOptions = {},
): Promise<StepResult> {
  const found = await underWay(project, env, id);
  if (!found.ok) return found.result;
  const { open, run } = found;
  let item: RunItem = found.item;
  const { config } = project;
  const started = env.now();
  const spent = exhausted(usageOf(item, started), allowanceOf(item, config.limits));
  if (spent) return stopOnLimit(open, run, item, spent, started);
  const refused = (message: string) => refusal(message, budgetOf(open, item, env.now()));

  const placed = headOf(open);
  if (!placed.ok) return refused(placed.message);
  const { head } = placed;
  const described = await describe(open, item, head, options.evidence);
  if (!described.ok) return refused(described.message);

  const notes: string[] = [];
  const loose = env
    .workspace()
    .uncommitted()
    .filter((path) => !isFile(project.root, options.evidence, path)).length;
  if (loose > 0) {
    notes.push(`${plural(loose, "file has", "files have")} changes that aren't committed: they aren't pushed.`);
  }
  const sent = await send(open, head, described.description, notes);
  if (!sent.ok) return refused(sent.message);
  if (item.pullRequest !== sent.number) {
    item = { ...item, pullRequest: sent.number };
    await save(open, run, item);
  }

  const timeLeft = allowanceOf(item, config.limits).hours * HOUR - usageOf(item, env.now()).elapsedMs;
  const ci = await awaitCi(project, env, head, Math.min(options.waitMs ?? DEFAULT_WAIT_MS, timeLeft));
  return settle(open, run, item, head, ci, notes);
}
