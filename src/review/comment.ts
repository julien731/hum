// A review cycle's result as the comment it leaves on the pull request, and read back from it. The
// text knows nothing of where it is posted (M2/TD-2). Anyone can comment on a public repository and
// copy the marker, so give `readReviews` only what trusted people wrote (M2/TD-12).

import { z } from "zod";
import { PASS_RESULTS, type PassResult, REVIEW_DEPTHS, type ReviewDepth, VERDICTS } from "../model/records.js";
import {
  type CriterionVerdict,
  type ReviewAnswer,
  type ReviewFinding,
  type Ruling,
  reviewResult,
  SEVERITIES,
  VERDICT_WORDS,
} from "./result.js";

/** Something the checks found that the evidence explains, for the reviewer to rule on. */
export interface Explanation {
  /** `E1`, `E2`…: how the reviewer names it in its answer. */
  id: string;
  /** What was found, in the words the check printed. */
  about: string;
}

export interface PostedReview {
  item: string;
  /** From 1, counted over the item's whole run. */
  cycle: number;
  commit: string;
  depth: ReviewDepth;
  independent: boolean;
  changedLines: number;
  result: PassResult;
  verdicts: CriterionVerdict[];
  findings: ReviewFinding[];
  rulings: Array<Ruling & { about: string }>;
}

const PostedSchema = z.object({
  item: z.string().min(1),
  cycle: z.int().positive(),
  commit: z.string().regex(/^[0-9a-f]{7,64}$/),
  depth: z.enum(REVIEW_DEPTHS),
  independent: z.boolean(),
  changedLines: z.int().nonnegative(),
  result: z.enum(PASS_RESULTS),
  verdicts: z.array(z.object({ criterion: z.string(), verdict: z.enum(VERDICTS), evidence: z.string() })),
  findings: z.array(
    z.object({
      id: z.string(),
      file: z.string(),
      line: z.int().positive(),
      severity: z.enum(SEVERITIES),
      why: z.string(),
    }),
  ),
  rulings: z.array(z.object({ id: z.string(), about: z.string(), accepted: z.boolean(), reason: z.string() })),
});

export function postedReview(
  about: Pick<PostedReview, "item" | "cycle" | "commit" | "depth" | "independent" | "changedLines">,
  answer: ReviewAnswer,
  explanations: readonly Explanation[],
): PostedReview {
  return {
    ...about,
    result: reviewResult(answer),
    verdicts: answer.verdicts,
    findings: answer.findings,
    rulings: answer.rulings.map((ruling) => ({
      ...ruling,
      about: explanations.find((each) => each.id === ruling.id)?.about ?? "",
    })),
  };
}

/** JSON that can sit inside an HTML comment: it never holds `-->`, and stays on one line. */
const commentJson = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");

/** Text for one cell of a table, on one line: a `|` in it would end the cell. */
const cell = (text: string) =>
  text
    .replace(/\s*\n\s*/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|");

const onOneLine = (text: string) => text.replace(/\s*\n\s*/g, " ");

export function findingLine(finding: ReviewFinding): string {
  return `${finding.id} (${finding.severity}) \`${finding.file}:${finding.line}\`: ${onOneLine(finding.why)}`;
}

export function rulingLine(ruling: PostedReview["rulings"][number]): string {
  return `${ruling.about}: ${ruling.accepted ? "accepted" : "refused"}. ${onOneLine(ruling.reason)}`;
}

export const NOT_INDEPENDENT =
  "This review was not independent: it ran in a fresh context, without the second family of models an independent review takes.";

/** `by` names the tool and the model that reviewed, when the project's pull requests say so. */
export function renderReviewComment(review: PostedReview, by: string | undefined): string {
  const lines = review.changedLines === 1 ? "1 changed line" : `${review.changedLines} changed lines`;
  const major = review.findings.filter((finding) => finding.severity === "major");
  const minor = review.findings.filter((finding) => finding.severity === "minor");
  const list = (title: string, entries: readonly string[]) =>
    entries.length === 0 ? [] : [`### ${title}`, "", ...entries.map((entry) => `- ${entry}`), ""];
  return [
    `<!-- hum:review ${commentJson(review)} -->`,
    `## Review of ${review.item}, cycle ${review.cycle}: ${review.result}`,
    "",
    `A ${review.depth} review of \`${review.commit}\`: ${lines} after the filter.${by === undefined ? "" : ` ${by}`}`,
    ...(review.independent ? [] : ["", NOT_INDEPENDENT]),
    "",
    "| Criterion | Verdict | Evidence |",
    "|---|---|---|",
    ...review.verdicts.map((each) => `| ${each.criterion} | ${VERDICT_WORDS[each.verdict]} | ${cell(each.evidence)} |`),
    "",
    ...list("Major findings", major.map(findingLine)),
    ...list("Minor findings", minor.map(findingLine)),
    ...list("Explanations in the evidence", review.rulings.map(rulingLine)),
    review.result === "passes"
      ? "Every criterion passes and no major finding is open."
      : "The item doesn't pass until every criterion passes, no major finding is open and every explanation is accepted.",
    "",
  ].join("\n");
}

const MARKER = /^<!-- hum:review (\{.*\}) -->\s*$/m;

/** The reviews of an item among comments, oldest first. One that can't be read is left out. */
export function readReviews(comments: readonly string[], item: string): PostedReview[] {
  const reviews: PostedReview[] = [];
  for (const comment of comments) {
    const json = MARKER.exec(comment)?.[1];
    if (json === undefined) continue;
    let value: unknown;
    try {
      value = JSON.parse(json);
    } catch {
      continue;
    }
    const parsed = PostedSchema.safeParse(value);
    if (parsed.success && parsed.data.item === item) reviews.push(parsed.data);
  }
  return reviews;
}
