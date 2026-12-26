// `hum item push`: sends the commit whose checks passed to the item's branch, opens or updates its
// draft pull request with the evidence, and waits for CI (M2/TD-6).

import { describeOwnCheck, runOwnChecks } from "../checks/own.js";
import { alwaysShown } from "../checks/shown.js";
import type { Ci } from "../code-host/contract.js";
import { renderEvidence, updateEvidence } from "../formats/evidence.js";
import { checksPassed, type RunItem } from "../model/records.js";
import type { Project } from "../project/project.js";
import { allowanceOf, exhausted, leftOf, usageOf } from "./budget.js";
import { branchOf } from "./cache.js";
import { compare, type GivenEvidence, headOf, isFile, ownSettings, short } from "./check.js";
import type { RunEnv } from "./env.js";
import { checkLines, composeEvidence, disclosure, EVIDENCE_SHAPE, readBuilderEvidence } from "./evidence.js";
import { budgetOf, refusal, type StepResult, save, stopOnLimit, underWay } from "./item.js";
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
async function awaitCi(
  project: Project,
  env: RunEnv,
  commit: string,
  waitMs: number,
): Promise<Ci & { settled: boolean }> {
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

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: scores above the limit of 15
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
  const { config, codeHost } = project;
  const started = env.now();
  const spent = exhausted(usageOf(item, started), allowanceOf(item, config.limits));
  if (spent) return stopOnLimit(open, run, item, spent, started);
  const refused = (message: string) => refusal(message, budgetOf(open, item, env.now()));

  const workspace = env.workspace();
  const branch = branchOf(id);
  const placed = headOf(open);
  if (!placed.ok) return refused(placed.message);
  const { head } = placed;
  const checks = item.checks;
  if (checks === undefined || checks.commit !== head || !checksPassed(checks)) {
    return refused(
      `The checks haven't passed on ${short(head)}, the commit this checkout is on. Run \`hum item check ${id}\` first.`,
    );
  }
  const pull = open.work.pullRequests.get(id);
  if (pull !== undefined && pull.branch !== branch) {
    return refused(
      `${id}'s pull request #${pull.number} comes from the branch ${pull.branch}, and Hum pushes ${id} to ${branch}. Close that pull request, or bring its work to ${branch}.`,
    );
  }

  const written = options.evidence?.text ?? pull?.description;
  if (written === undefined) {
    return refused(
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
  if (!read.ok) {
    const from =
      options.evidence === undefined
        ? `The description of pull request #${pull?.number} can't be used as ${id}'s evidence. Pass it again with --evidence <file>.`
        : `The evidence isn't complete.`;
    return refused([from, ...read.problems.map((problem) => `  ${problem}`)].join("\n"));
  }
  const builder = read.evidence;

  const compared = await compare(open);
  if (!compared.ok) return refused(compared.message);
  const unexplained = runOwnChecks(compared.comparison, ownSettings(open), builder.deviations).flatMap(
    describeOwnCheck,
  );
  if (unexplained.length > 0) {
    return refused(["The evidence to push doesn't explain what the checks found.", ...unexplained].join("\n"));
  }

  const evidence = composeEvidence({
    item: id,
    builder,
    commit: head,
    checks: checkLines(checks, { commands: config.checks.commands.length, comments: config.checks.comments }),
    alwaysShown: alwaysShown(compared.comparison, config.sensitivePaths),
    disclosure: config.aiDisclosure ? disclosure(item) : undefined,
  });
  const description = pull === undefined ? renderEvidence(evidence) : updateEvidence(pull.description, evidence);

  const notes: string[] = [];
  const loose = workspace.uncommitted().filter((path) => !isFile(project.root, options.evidence, path)).length;
  if (loose > 0) {
    notes.push(`${plural(loose, "file has", "files have")} changes that aren't committed: they aren't pushed.`);
  }
  try {
    workspace.push(branch);
  } catch (error) {
    return refused(`git couldn't push ${branch}.\n${(error as Error).message}`);
  }
  notes.push(`Pushed ${short(head)} to ${branch}.`);
  let number = pull?.number;
  try {
    if (number === undefined) {
      number = await codeHost.openPullRequest({ branch, title: `${id}: ${open.item.title}`, description, draft: true });
      notes.push(`Opened the draft pull request #${number}.`);
    } else if (description !== pull?.description) {
      await codeHost.updateDescription(number, description);
      notes.push(`Updated the evidence of pull request #${number}.`);
    }
  } catch (error) {
    return refused(
      `${notes.join("\n")}\nThe code host refused the pull request: ${(error as Error).message}\nRun \`hum item push ${id}\` again once that is sorted out.`,
    );
  }
  if (item.pullRequest !== number) {
    item = { ...item, pullRequest: number };
    await save(open, run, item);
  }

  const timeLeft = allowanceOf(item, config.limits).hours * HOUR - usageOf(item, env.now()).elapsedMs;
  const ci = await awaitCi(project, env, head, Math.min(options.waitMs ?? DEFAULT_WAIT_MS, timeLeft));
  const now = env.now();
  const finished = ci.checks.filter((check) => check.state !== "running").length;
  if (!ci.settled) {
    const where =
      ci.state === "absent"
        ? `No CI has reported on ${short(head)} yet.`
        : `CI is still running on ${short(head)}: ${finished} of ${plural(ci.checks.length, "check")} finished.`;
    return {
      ok: false,
      out: `${notes.join("\n")}\n`,
      err: `${where} Run \`hum item push ${id}\` again to go on waiting: it pushes nothing new.\n`,
      budget: budgetOf(open, item, now),
    };
  }

  const before = item.ci;
  const result = ci.state === "running" ? "failing" : ci.state;
  item = { ...item, ci: { commit: head, at: stamp(now), result } };
  if (result !== "failing") {
    await save(open, run, item);
    notes.push(
      result === "absent"
        ? `No CI reported on ${short(head)} within a minute of the push: this project has none, and this step passes without it.`
        : `CI passed on ${short(head)}: ${plural(ci.checks.length, "check")}.`,
      `${id}'s draft pull request #${number} is ready for its review.`,
    );
    return { ok: true, out: `${notes.join("\n")}\n`, err: "", budget: budgetOf(open, item, now) };
  }

  const failed = ci.checks.filter((check) => check.state === "failing");
  const report = [
    ...notes,
    "",
    `CI failed on ${short(head)}:`,
    ...failed.flatMap((check) => [
      `  ✗ ${check.name}${check.summary === undefined ? "" : `: ${check.summary}`}`,
      ...(check.url === undefined ? [] : [`    ${check.url}`]),
    ]),
    ...(ci.checks.length > failed.length
      ? [`  ${plural(ci.checks.length - failed.length, "other check")} passed.`]
      : []),
    "",
  ].join("\n");
  const usage = usageOf(item, now);
  const allowance = allowanceOf(item, config.limits);
  const afterFix = before?.result === "failing" && before.commit !== head;
  const reached =
    exhausted(usage, allowance) ??
    (afterFix && leftOf("ci-fix-rounds", usage, allowance) === 0 ? "ci-fix-rounds" : undefined);
  if (reached) return stopOnLimit(open, run, item, reached, now, report);
  if (afterFix) item = count(item, "ci-fix-rounds");
  await save(open, run, item);
  const counted = afterFix ? " It failed after a fix, which counts as a CI fix round." : "";
  return {
    ok: false,
    out: report,
    err: `CI failed on ${short(head)}: ${failed.map((check) => check.name).join(", ")}.${counted}\n`,
    budget: budgetOf(open, item, now),
  };
}
