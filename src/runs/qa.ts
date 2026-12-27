// `hum item qa`: a second run with nobody in the session, which exercises the result against each
// acceptance criterion by running it, where the review reads the change (M2/TD-11). It needs write
// access to run anything, so what it leaves behind is checked before its verdicts count.

import type { QaPass, RunItem } from "../model/records.js";
import type { Project } from "../project/project.js";
import { filterChanges } from "../review/filter.js";
import { QA_SHAPE, qaPrompt } from "../review/prompt.js";
import { type CriterionVerdict, qaResult, readQaAnswer, VERDICT_WORDS } from "../review/result.js";
import { chooseChecker } from "../review/reviewer.js";
import { planSection } from "./brief.js";
import { allowanceOf, exhausted, usageOf } from "./budget.js";
import { compare, headOf, short } from "./check.js";
import type { RunEnv } from "./env.js";
import { ask, by, placed } from "./headless.js";
import { budgetOf, type OpenItem, refusal, type StepResult, save, stopOnLimit, underWay } from "./item.js";
import { builderOf, QA_STEP, stamp, withQa } from "./record.js";

/** A record a person reads keeps a line of each verdict's evidence, not a page. */
const EVIDENCE_KEPT = 400;

const kept = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > EVIDENCE_KEPT ? `${line.slice(0, EVIDENCE_KEPT - 1)}…` : line;
};

/** Why a pass that has ended can't be believed: it ran on something other than the commit as pushed. */
function spoiledBy(open: OpenItem, head: string): string | undefined {
  const { id } = open.item;
  const at = headOf(open);
  if (!at.ok || at.head !== head) {
    return `The QA pass moved the checkout off ${short(head)}, so its verdicts aren't recorded. Put the branch back on that commit, then run \`hum item qa ${id}\` again.`;
  }
  const changed = open.env.workspace().modified();
  if (changed.length === 0) return undefined;
  return [
    `The QA pass changed files git tracks, so what it ran wasn't ${short(head)} as it was pushed, and its verdicts aren't recorded:`,
    ...changed.map((path) => `  ${path}`),
    `Put them back, then run \`hum item qa ${id}\` again.`,
  ].join("\n");
}

/** The criteria the review and the QA pass don't say the same of, on the same commit. */
export function disagreements(item: RunItem): string[] {
  const review = item.reviews.at(-1);
  const qa = item.qaPasses.at(-1);
  if (review === undefined || qa === undefined || review.commit !== qa.commit) return [];
  return qa.verdicts.flatMap((checked) => {
    const reviewed = review.verdicts.find((each) => each.criterion === checked.criterion);
    if (reviewed === undefined || reviewed.verdict === checked.verdict) return [];
    const said = (verdict: keyof typeof VERDICT_WORDS) =>
      verdict === "cant-tell" ? "couldn't tell" : `says it ${VERDICT_WORDS[verdict]}`;
    const why = checked.evidence === undefined ? "" : `: ${checked.evidence}`;
    return [`${checked.criterion}: the review ${said(reviewed.verdict)}, the QA pass ${said(checked.verdict)}${why}`];
  });
}

function report(id: string, qa: QaPass, verdicts: readonly CriterionVerdict[], who: string): string {
  const marks = { passes: "✓", fails: "✗", "cant-tell": "?" } as const;
  return [
    `QA pass of ${id} on ${short(qa.commit)}: ${qa.result}`,
    `  Run by ${who}.`,
    "",
    "Criteria",
    ...verdicts.map(
      (each) => `  ${marks[each.verdict]} ${each.criterion} ${VERDICT_WORDS[each.verdict]}: ${each.evidence}`,
    ),
    "",
  ].join("\n");
}

/** What comes after a QA pass that passed. */
function next(id: string, item: RunItem, head: string): string {
  const reviewed = item.reviews.at(-1);
  return reviewed?.commit === head && reviewed.result === "passes"
    ? `The QA pass passed. \`hum item ready ${id}\` hands the pull request to a person.`
    : `The QA pass passed. \`hum item review ${id}\` runs the review.`;
}

export async function qaItem(project: Project, env: RunEnv, id: string): Promise<StepResult> {
  const found = await underWay(project, env, id);
  if (!found.ok) return found.result;
  const { open, run, item } = found;
  const { config } = project;
  const started = env.now();
  const spent = exhausted(usageOf(item, started), allowanceOf(item, config.limits));
  if (spent) return stopOnLimit(open, run, item, spent, started);
  const budget = () => budgetOf(open, item, env.now());
  const refused = (message: string) => refusal(message, budget());
  if (!config.qa.enabled) {
    const off =
      "The QA pass is turned off for this project (`qa.enabled: false` in hum/config.yaml): there is nothing to run.\n";
    return { ok: true, out: off, err: "", budget: budget() };
  }

  const at = placed(open, item);
  if (!at.ok) return refused(at.message);
  const { head } = at;
  const last = item.qaPasses.at(-1);
  if (last?.commit === head && last.result === "passes") {
    return refused(`The QA pass already passed on ${short(head)}.`);
  }
  const checker = chooseChecker({
    builder: builderOf(item),
    roles: config.roles,
    installed: (tool) => env.launcher().installed(tool),
  });
  if (!checker.ok) return refused(checker.message);
  const compared = await compare(open);
  if (!compared.ok) return refused(compared.message);

  const criteria = open.item.criteria.map((criterion) => criterion.id);
  const asked = await ask<CriterionVerdict[]>(
    open,
    { run, item },
    {
      step: QA_STEP,
      agent: checker,
      prompt: qaPrompt({
        skill: env.skill("qa"),
        item: { id, title: open.item.title, criteria },
        planSection: planSection(open.feature.planText, open.item),
        commit: head,
        changed: filterChanges(compared.comparison, config.review.ignore).kept.map((change) => change.path),
        commands: config.checks.commands,
      }),
      write: true,
      minutes: config.qa.minutes,
      setting: "qa.timeout_minutes",
      shape: QA_SHAPE,
      read: (message) => readQaAnswer(message, criteria),
      spoiled: () => spoiledBy(open, head),
    },
  );

  const now = env.now();
  if (!asked.outcome.ok) {
    await save(asked.open, asked.run, asked.item);
    return {
      ...refusal(`The QA pass of ${id} gave no result.\n${asked.outcome.message}`),
      budget: budgetOf(open, asked.item, now),
    };
  }
  const verdicts = asked.outcome.answer;
  const qa: QaPass = {
    commit: head,
    at: stamp(now),
    role: checker.role,
    tool: checker.tool,
    model: checker.model,
    result: qaResult(verdicts),
    verdicts: verdicts.map(({ criterion, verdict, evidence }) => ({ criterion, verdict, evidence: kept(evidence) })),
  };
  const checked = withQa(asked.item, qa);
  await save(asked.open, asked.run, checked);
  const differ = disagreements(checked);
  const out = [
    report(id, qa, verdicts, by(checker)),
    ...(differ.length === 0
      ? []
      : ["Where the review and the QA pass disagree", ...differ.map((line) => `  ${line}`), ""]),
  ].join("\n");
  if (qa.result === "passes") {
    return { ok: true, out: `${out}\n${next(id, checked, head)}\n`, err: "", budget: budgetOf(open, checked, now) };
  }
  const failing = verdicts.filter((each) => each.verdict === "fails").map((each) => each.criterion);
  return {
    ok: false,
    out,
    err: `The QA pass didn't pass on ${short(head)}: ${failing.join(", ")} failed when run. Fix what it shows, then check, push, review and run it again.\n`,
    budget: budgetOf(open, checked, now),
  };
}
