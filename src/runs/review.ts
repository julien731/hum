// `hum item review`: the one independent review of an item, on the commit CI passed on (M2/BR-5).
// Its result is a comment on the draft pull request, and what it counted goes in the run record.
// `hum item contest` records the builder's reason for leaving a finding (M2/TD-6).

import type { Comparison } from "../checks/comparison.js";
import { describeFinding } from "../checks/findings.js";
import { type OwnSettings, runOwnChecks } from "../checks/own.js";
import { deviationsIn } from "../formats/evidence.js";
import { commentLinesAdded } from "../metrics/comment-lines.js";
import type { ReviewCycle, RunItem } from "../model/records.js";
import type { Project } from "../project/project.js";
import {
  type Explanation,
  findingLine,
  type PostedReview,
  postedReview,
  renderReviewComment,
  rulingLine,
} from "../review/comment.js";
import { type Depth, depthOf, filterChanges, renderDiff } from "../review/filter.js";
import { type Contested, REVIEW_SHAPE, reviewPrompt } from "../review/prompt.js";
import { type ReviewAnswer, readReviewAnswer, VERDICT_WORDS } from "../review/result.js";
import { chooseReviewer, type Reviewer } from "../review/reviewer.js";
import { planSection } from "./brief.js";
import { allowanceOf, exhausted, leftOf, usageOf } from "./budget.js";
import { compare, ownSettings, short } from "./check.js";
import type { RunEnv } from "./env.js";
import { ask, by, latest, placed, unanswered } from "./headless.js";
import { budgetOf, type OpenItem, refusal, type StepResult, save, stopOnLimit, underWay } from "./item.js";
import { postedReviews } from "./posted.js";
import { builderOf, REVIEW_STEP, stamp, withContest, withReview } from "./record.js";

/** The file the reviewer is handed, at the project's root. */
export const DIFF_FILE = ".hum-review.diff";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What the checks found that the evidence explains: the reviewer rules on each reason (M2/BR-7). */
export function explanationsOf(comparison: Comparison, settings: OwnSettings, deviations: string): Explanation[] {
  const left = new Set(
    runOwnChecks(comparison, settings, deviations).flatMap((check) => check.findings.map(describeFinding)),
  );
  return runOwnChecks(comparison, settings, "")
    .flatMap((check) => check.findings.map(describeFinding))
    .filter((found) => !left.has(found))
    .map((about, index) => ({ id: `E${index + 1}`, about }));
}

/** The findings of the last cycle the builder contested, as that cycle's comment words them. */
function contestedOf(item: RunItem, last: PostedReview | undefined): Contested[] {
  const cycle = item.reviews.at(-1);
  if (cycle === undefined || last === undefined || last.commit !== cycle.commit) return [];
  return cycle.contested.flatMap(({ finding, reason }) => {
    const found = last.findings.find((each) => each.id === finding);
    return found === undefined ? [] : [{ finding: found, reason }];
  });
}

/** Why a commit that was reviewed isn't reviewed again, or undefined when it may be. */
function alreadyReviewed(id: string, head: string, item: RunItem, last: PostedReview | undefined): string | undefined {
  if (last?.commit !== head) return undefined;
  if (last.result === "passes") return `The review already passed on ${short(head)}: cycle ${last.cycle}.`;
  if ((item.reviews.at(-1)?.contested.length ?? 0) > 0) return undefined;
  return `The review already ran on ${short(head)} and didn't pass: cycle ${last.cycle}. Fix what it found, then check and push, or contest a finding with \`hum item contest ${id} --finding <F1> --reason "<why>"\`.`;
}

function report(review: PostedReview, reviewer: Reviewer, depth: Depth, posted: string): string {
  const marks = { passes: "✓", fails: "✗", "cant-tell": "?" } as const;
  const major = review.findings.filter((finding) => finding.severity === "major");
  const minor = review.findings.filter((finding) => finding.severity === "minor");
  const group = (title: string, lines: readonly string[]) =>
    lines.length === 0 ? [] : ["", title, ...lines.map((line) => `  ${line}`)];
  return [
    `Review of ${review.item}, cycle ${review.cycle}, on ${short(review.commit)}: ${review.result}`,
    `  A ${review.depth} review by ${by(reviewer)}: ${depth.why}.`,
    ...(reviewer.independent
      ? []
      : [`  Not independent: ${reviewer.because}. It ran in a fresh context, without a second family of models.`]),
    ...group(
      "Criteria",
      review.verdicts.map(
        (each) => `${marks[each.verdict]} ${each.criterion} ${VERDICT_WORDS[each.verdict]}: ${each.evidence}`,
      ),
    ),
    ...group("Major findings", major.map(findingLine)),
    ...group("Minor findings, which don't fail the review", minor.map(findingLine)),
    ...group("Explanations in the evidence", review.rulings.map(rulingLine)),
    "",
    posted,
    "",
  ].join("\n");
}

/** What keeps a review from passing, in a line. */
function shortfall(review: PostedReview): string {
  const failing = review.verdicts.filter((each) => each.verdict !== "passes").length;
  const major = review.findings.filter((finding) => finding.severity === "major").length;
  const refused = review.rulings.filter((ruling) => !ruling.accepted).length;
  return [
    ...(failing > 0 ? [`${plural(failing, "criterion doesn't", "criteria don't")} pass`] : []),
    ...(major > 0 ? [`${plural(major, "major finding is", "major findings are")} open`] : []),
    ...(refused > 0 ? [`${plural(refused, "explanation was", "explanations were")} refused`] : []),
  ].join(", ");
}

function cycleOf(review: PostedReview, reviewer: Reviewer, commentLines: number, at: Date): ReviewCycle {
  return {
    commit: review.commit,
    at: stamp(at),
    role: reviewer.role,
    tool: reviewer.tool,
    model: reviewer.model,
    result: review.result,
    depth: review.depth,
    independent: review.independent,
    changedLines: review.changedLines,
    commentLines,
    verdicts: review.verdicts.map(({ criterion, verdict }) => ({ criterion, verdict })),
    findings: {
      major: review.findings.filter((finding) => finding.severity === "major").length,
      minor: review.findings.filter((finding) => finding.severity === "minor").length,
      fixed: 0,
    },
    contested: [],
  };
}

/** What comes after a review that passed. */
function next(open: OpenItem, item: RunItem, head: string): string {
  const { id } = open.item;
  const checked = item.qaPasses.at(-1);
  const qa = open.project.config.qa.enabled && !(checked?.commit === head && checked.result === "passes");
  return qa
    ? `The review passed. \`hum item qa ${id}\` runs the QA pass.`
    : `The review passed. \`hum item ready ${id}\` hands the pull request to a person.`;
}

export async function reviewItem(project: Project, env: RunEnv, id: string): Promise<StepResult> {
  const found = await underWay(project, env, id);
  if (!found.ok) return found.result;
  const { open, run, item } = found;
  const { config } = project;
  const started = env.now();
  const usage = usageOf(item, started);
  const allowance = allowanceOf(item, config.limits);
  const spent = exhausted(usage, allowance);
  if (spent) return stopOnLimit(open, run, item, spent, started);
  const refused = (message: string) => refusal(message, budgetOf(open, item, env.now()));

  const at = placed(open, item);
  if (!at.ok) return refused(at.message);
  const { head, pull } = at;
  const last = (await postedReviews(project, pull.number, id)).at(-1);
  const again = alreadyReviewed(id, head, item, last);
  if (again !== undefined) return refused(again);
  // Only a review that would run needs a cycle: a commit already reviewed is refused above, with none left too.
  if (leftOf("review-cycles", usage, allowance) === 0) return stopOnLimit(open, run, item, "review-cycles", started);
  const reviewer = chooseReviewer(
    { builder: builderOf(item), roles: config.roles, installed: (tool) => env.launcher().installed(tool) },
    config.review.reviewer,
  );
  if (!reviewer.ok) return refused(reviewer.message);
  const compared = await compare(open);
  if (!compared.ok) return refused(compared.message);
  const { comparison } = compared;

  const reviewed = filterChanges(comparison, config.review.ignore);
  const depth = depthOf(reviewed, { fullAbove: config.review.fullAbove, sensitivePaths: config.sensitivePaths });
  const deviations = deviationsIn(pull.description) ?? "";
  const explanations = explanationsOf(comparison, ownSettings(open), deviations);
  const criteria = open.item.criteria.map((criterion) => criterion.id);
  const prompt = reviewPrompt({
    skill: env.skill("review"),
    item: { id, title: open.item.title, criteria },
    planSection: planSection(open.feature.planText, open.item),
    commit: head,
    diffFile: DIFF_FILE,
    depth: depth.depth,
    depthWhy: depth.why,
    explanations,
    deviations,
    contested: contestedOf(item, last),
  });

  const takeBack = env.workspace().lend(DIFF_FILE, renderDiff(comparison, reviewed));
  if (takeBack === undefined) {
    return refused(
      `\`${DIFF_FILE}\` is already in the checkout, where the review's diff goes, and Hum doesn't write over a file that isn't its own. Move it or delete it, then run \`hum item review ${id}\` again.`,
    );
  }
  const asked = await ask<ReviewAnswer>(
    open,
    { run, item },
    {
      step: REVIEW_STEP,
      agent: reviewer,
      prompt,
      write: false,
      minutes: config.review.minutes,
      setting: "review.timeout_minutes",
      shape: REVIEW_SHAPE,
      read: (message) =>
        readReviewAnswer(
          message,
          criteria,
          explanations.map((each) => each.id),
        ),
    },
  ).finally(takeBack);

  const now = env.now();
  if (!asked.outcome.ok) {
    const none = `The review of ${id} gave no result, and no review cycle is counted.\n${asked.outcome.message}`;
    return unanswered(asked, asked.outcome.limit, none, now);
  }

  const review = postedReview(
    {
      item: id,
      cycle: asked.item.reviewCycles + 1,
      commit: head,
      depth: depth.depth,
      independent: reviewer.independent,
      changedLines: reviewed.changedLines,
    },
    asked.outcome.answer,
    explanations,
  );
  try {
    await project.codeHost.comment(
      pull.number,
      renderReviewComment(review, config.aiDisclosure ? `Reviewed by ${by(reviewer)}.` : undefined),
    );
  } catch (error) {
    // The result is read back from the comment, so there is no cycle without one. What the run took still counts.
    const unposted = await latest(asked);
    await save(unposted.open, unposted.run, unposted.item);
    return {
      ok: false,
      out: report(review, reviewer, depth, `Not posted on pull request #${pull.number}.`),
      err: `The code host refused the review's comment on pull request #${pull.number}: ${(error as Error).message}\nNo review cycle is counted. Run \`hum item review ${id}\` again once that is sorted out.\n`,
      budget: budgetOf(open, unposted.item, now),
    };
  }
  const posted = await latest(asked);
  const commentLines = commentLinesAdded(comparison, reviewed.kept);
  const counted = withReview(posted.item, cycleOf(review, reviewer, commentLines, now));
  const out = report(review, reviewer, depth, `Posted on pull request #${pull.number}.`);
  if (review.result === "passes") {
    await save(posted.open, posted.run, counted);
    return { ok: true, out: `${out}\n${next(open, counted, head)}\n`, err: "", budget: budgetOf(open, counted, now) };
  }
  // The cycle that doesn't pass with none left stops the item here, not at the next attempt.
  if (leftOf("review-cycles", usageOf(counted, now), allowanceOf(counted, config.limits)) === 0) {
    return stopOnLimit(posted.open, posted.run, counted, "review-cycles", now, out);
  }
  await save(posted.open, posted.run, counted);
  return {
    ok: false,
    out,
    err: `The review didn't pass on ${short(head)}: ${shortfall(review)}. Fix each finding, or contest it with \`hum item contest ${id} --finding <F1> --reason "<why>"\`, then check, push and review again.\n`,
    budget: budgetOf(open, counted, now),
  };
}

/** Records why the builder leaves a major finding of the last review as it is. The next cycle is told. */
export async function contestFinding(
  project: Project,
  env: RunEnv,
  id: string,
  contest: { finding: string; reason: string },
): Promise<StepResult> {
  const found = await underWay(project, env, id);
  if (!found.ok) return found.result;
  const { open, run, item } = found;
  const refused = (message: string) => refusal(message, budgetOf(open, item, env.now()));
  const pull = open.work.pullRequests.get(id);
  const cycle = item.reviews.at(-1);
  const last = pull === undefined ? undefined : (await postedReviews(project, pull.number, id)).at(-1);
  if (cycle === undefined || last === undefined || last.commit !== cycle.commit) {
    return refused(`${id} has no review to contest yet. \`hum item review ${id}\` runs one.`);
  }
  if (last.result === "passes") return refused(`The last review of ${id} passed: there is nothing to contest.`);
  const wanted = contest.finding.toUpperCase();
  const finding = last.findings.find((each) => each.id === wanted);
  const major = last.findings.filter((each) => each.severity === "major").map((each) => each.id);
  if (finding === undefined || finding.severity !== "major") {
    const why =
      finding === undefined
        ? `The last review of ${id} has no finding ${contest.finding}.`
        : `${finding.id} is a minor finding: it doesn't fail the review, so there is nothing to contest.`;
    const which = major.length === 0 ? "It has no major finding." : `Its major findings: ${major.join(", ")}.`;
    return refused(`${why} ${which}`);
  }
  const contested = withContest(item, finding.id, contest.reason);
  await save(open, run, contested);
  return {
    ok: true,
    out: `${finding.id} is contested: ${contest.reason}\nThe next review of ${id} is told, and rules on your reason. \`hum item review ${id}\` runs it.\n`,
    err: "",
    budget: budgetOf(open, contested, env.now()),
  };
}
