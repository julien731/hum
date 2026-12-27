// `hum item ready`: hands the pull request to a person, once the checks, CI, the review and the QA
// pass have all passed on the commit it holds (M2/TD-6). From here a person reviews and merges.

import { parseEvidence, updateEvidence } from "../formats/evidence.js";
import { checksPassed, type RunItem } from "../model/records.js";
import type { Project } from "../project/project.js";
import type { PostedReview } from "../review/comment.js";
import { short } from "./check.js";
import type { RunEnv } from "./env.js";
import { disclosure, reviewSection } from "./evidence.js";
import { budgetOf, refusal, type StepResult, save, underWay } from "./item.js";
import { postedReviews } from "./posted.js";
import { disagreements } from "./qa.js";
import { handOver } from "./record.js";

/** What hasn't passed on the commit the pull request holds, each with the step that gets it there. */
function missing(
  id: string,
  commit: string,
  item: RunItem,
  review: PostedReview | undefined,
  qaEnabled: boolean,
): string[] {
  const lacks: string[] = [];
  if (item.checks?.commit !== commit || !checksPassed(item.checks)) {
    lacks.push(`the checks haven't passed on it: \`hum item check ${id}\``);
  }
  if (item.ci?.commit !== commit || item.ci.result === "failing") {
    lacks.push(`CI hasn't passed on it: \`hum item push ${id}\``);
  }
  const reviewAgain = `\`hum item review ${id}\``;
  if (review === undefined) lacks.push(`it has no review: ${reviewAgain}`);
  else if (review.commit !== commit) {
    lacks.push(`the review ran on ${short(review.commit)}, and the commit has changed since: ${reviewAgain}`);
  } else if (review.result !== "passes") {
    lacks.push(`the review didn't pass on it, in cycle ${review.cycle}: fix what it found, then ${reviewAgain}`);
  }
  if (!qaEnabled) return lacks;
  const qaAgain = `\`hum item qa ${id}\``;
  const qa = item.qaPasses.at(-1);
  if (qa === undefined) lacks.push(`it has no QA pass: ${qaAgain}`);
  else if (qa.commit !== commit) {
    lacks.push(`the QA pass ran on ${short(qa.commit)}, and the commit has changed since: ${qaAgain}`);
  } else if (qa.result !== "passes") {
    lacks.push(`the QA pass didn't pass on it: fix what it showed, then ${qaAgain}`);
  }
  return lacks;
}

export async function readyItem(project: Project, env: RunEnv, id: string): Promise<StepResult> {
  const found = await underWay(project, env, id, { handedOver: true });
  if (!found.ok) return found.result;
  const { open, run, item } = found;
  const { config, codeHost, room } = project;
  const refused = (message: string) => refusal(message, budgetOf(open, item, env.now()));

  const pull = open.work.pullRequests.get(id);
  if (pull === undefined) return refused(`${id} has no pull request yet. \`hum item push ${id}\` opens it.`);
  const { commit } = pull;
  const review = (await postedReviews(project, pull.number, id)).at(-1);
  const lacks = missing(id, commit, item, review, config.qa.enabled);
  if (lacks.length > 0 || review === undefined) {
    return refused(
      [
        `${id} isn't ready for a person. Its pull request #${pull.number} holds ${short(commit)}, and:`,
        ...lacks.map((lack) => `  ${lack}`),
      ].join("\n"),
    );
  }
  const written = parseEvidence(pull.description);
  if (!written.ok) {
    return refused(
      `The description of pull request #${pull.number} can't be read as ${id}'s evidence: ${written.error}. Write it again with \`hum item push ${id} --evidence <file>\`.`,
    );
  }

  const qa = config.qa.enabled ? item.qaPasses.at(-1) : undefined;
  const differ = qa === undefined ? [] : disagreements(item);
  const description = updateEvidence(pull.description, {
    ...written.evidence,
    review: reviewSection(review, qa),
    aiDisclosure: config.aiDisclosure ? disclosure(item) : undefined,
    disagreements: differ,
  });
  if (description !== pull.description) await codeHost.updateDescription(pull.number, description);
  await room.markVerified(
    open.record.ref,
    review.verdicts.map((each) => each.criterion),
  );
  if (pull.state === "draft") await codeHost.markReady(pull.number);
  await room.setStatus(open.record.ref, { status: "in-review" });
  const now = env.now();
  const handed = handOver(item, now);
  await save(open, run, handed);

  return {
    ok: true,
    out: [
      `${id} is ready for a person: pull request #${pull.number} is marked ready for review.`,
      `  The checks, CI, the review${qa === undefined ? "" : " and the QA pass"} passed on ${short(commit)}, and its evidence says so.`,
      ...(review.independent ? [] : ["  The review was not independent, and the evidence says that too."]),
      ...(differ.length === 0
        ? []
        : [
            "  Where to look names what the review and the QA pass disagree on:",
            ...differ.map((line) => `    ${line}`),
          ]),
      "A person accepts it by merging. Hum never merges.",
      "",
    ].join("\n"),
    err: "",
    budget: budgetOf(open, handed, now),
  };
}
