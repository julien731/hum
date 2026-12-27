// An item's evidence has two authors. The builder says what the change is for, what proves each
// criterion, how risky it is, where it departs from the plan and where to look. Hum adds what it
// knows for itself, so that none of it rests on the builder's word: the commit, the checks it ran,
// the changes a reviewer is always shown, and which tools and models did the work.

import { type Evidence, parseEvidence, type RiskLevel } from "../formats/evidence.js";
import type { WorkItem } from "../model/documents.js";
import type { ChecksRun, QaPass, RunItem } from "../model/records.js";
import type { AgentTool } from "../model/roles.js";
import { findingLine, NOT_INDEPENDENT, type PostedReview } from "../review/comment.js";
import { VERDICT_WORDS } from "../review/result.js";
import { BUILD_STEP, QA_STEP, REVIEW_STEP } from "./record.js";

/** The builder's part of an item's evidence. */
export interface BuilderEvidence {
  intent: string;
  proof: string;
  deviations: string;
  risk: { level: RiskLevel; notes: string };
  reviewFocus: string;
}

export type ReadBuilderEvidence = { ok: true; evidence: BuilderEvidence } | { ok: false; problems: string[] };

/** What the builder writes, shown when a push comes without it. */
export const EVIDENCE_SHAPE = [
  "## Intent",
  "What the change is for, in a few lines.",
  "",
  "## Proof",
  "For each acceptance criterion, by its ID: what shows it is met.",
  "",
  "## Deviations",
  "Where the work departs from the plan, and why. `None.` when it doesn't.",
  "",
  "## Risk",
  "**Level:** low | medium | high",
  "",
  "What could go wrong, and for whom.",
  "",
  "## Where to look",
  "Where a reviewer's attention matters most.",
].join("\n");

const cited = (text: string, id: string) =>
  new RegExp(`(?<![\\w-])${id.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}(?![\\w-])`).test(text);

/**
 * Reads the builder's part from what the builder wrote, or from a description Hum wrote before.
 * What Hum adds itself is dropped: it is written again at each push.
 */
export function readBuilderEvidence(text: string, item: WorkItem): ReadBuilderEvidence {
  const marker = `<!-- hum:evidence item=${item.id} -->`;
  const parsed = parseEvidence(/<!--\s*hum:evidence\b/.test(text) ? text : `${marker}\n${text}`);
  if (!parsed.ok) return { ok: false, problems: [`${parsed.error}.`] };
  const { evidence } = parsed;
  const problems: string[] = [];
  if (evidence.item !== item.id) problems.push(`Its marker names ${evidence.item}, not ${item.id}.`);
  if (evidence.intent === "") problems.push('"## Intent" is empty.');
  if (evidence.proof === "") problems.push('"## Proof" is empty.');
  if (evidence.reviewFocus === "") problems.push('"## Where to look" is empty.');
  if (evidence.deviations === undefined || evidence.deviations === "") {
    problems.push('It has no "## Deviations": write `None.` under it when the work follows the plan.');
  }
  const unproven = item.criteria.map((criterion) => criterion.id).filter((id) => !cited(evidence.proof, id));
  if (evidence.proof !== "" && unproven.length > 0) {
    problems.push(`"## Proof" doesn't name ${unproven.join(", ")}: say what shows each criterion is met, by its ID.`);
  }
  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    evidence: {
      intent: evidence.intent,
      proof: evidence.proof,
      deviations: evidence.deviations ?? "",
      risk: { level: evidence.risk.level, notes: evidence.risk.notes },
      reviewFocus: evidence.reviewFocus,
    },
  };
}

const TOOL_NAMES: Record<AgentTool, string> = {
  "claude-code": "Claude Code",
  codex: "Codex CLI",
  opencode: "OpenCode",
};

/** The tool and the model of the last step of a kind, with the role it asked for. */
function lastBy(item: RunItem, name: string): string | undefined {
  const step = item.steps.findLast((each) => each.step === name && each.tool !== undefined);
  if (step?.tool === undefined) return undefined;
  return `${TOOL_NAMES[step.tool]} with ${step.model ?? "a model it didn't report"} (${step.role} role)`;
}

/**
 * Which tools and models built the item, reviewed it and ran its QA pass, from its run. A person's
 * own terminal isn't one.
 */
export function disclosure(item: RunItem): string {
  const pairings: string[] = [];
  let role = "";
  for (const step of item.steps) {
    if (step.step !== BUILD_STEP || step.tool === undefined) continue;
    role = step.role;
    const pairing = `${TOOL_NAMES[step.tool]} with ${step.model ?? "a model it didn't report"}`;
    if (pairings.at(-1) !== pairing) pairings.push(pairing);
  }
  const reviewed = lastBy(item, REVIEW_STEP);
  const checked = lastBy(item, QA_STEP);
  return [
    pairings.length === 0
      ? "Built in a session that didn't report its agent tool."
      : `Built by ${pairings.join(", then ")} (${role} role).`,
    ...(reviewed === undefined ? [] : [`Reviewed by ${reviewed}.`]),
    ...(checked === undefined ? [] : [`QA pass by ${checked}.`]),
  ].join(" ");
}

/**
 * The Review section of the evidence: what the review and the QA pass said of the commit a person
 * is asked to look at. `qa` is undefined when the project runs no QA pass.
 */
export function reviewSection(review: PostedReview, qa: QaPass | undefined): string {
  const checked = (criterion: string) => {
    if (qa === undefined) return "";
    const verdict = qa.verdicts.find((each) => each.criterion === criterion)?.verdict;
    return verdict === undefined ? " |" : ` ${VERDICT_WORDS[verdict]} |`;
  };
  const minor = review.findings.filter((finding) => finding.severity === "minor");
  return [
    `**Commit:** ${review.commit}`,
    "",
    `The final review passed in cycle ${review.cycle}, as a ${review.depth} review of ${
      review.changedLines === 1 ? "1 changed line" : `${review.changedLines} changed lines`
    }. ${qa === undefined ? "The project runs no QA pass." : "The QA pass passed."}`,
    ...(review.independent ? [] : ["", NOT_INDEPENDENT]),
    "",
    qa === undefined ? "| Criterion | Review |" : "| Criterion | Review | QA pass |",
    qa === undefined ? "|---|---|" : "|---|---|---|",
    ...review.verdicts.map(
      (each) => `| ${each.criterion} | ${VERDICT_WORDS[each.verdict]} |${checked(each.criterion)}`,
    ),
    ...(minor.length === 0
      ? []
      : [
          "",
          "Minor findings, which don't fail the review:",
          "",
          ...minor.map((finding) => `- ${findingLine(finding)}`),
        ]),
  ].join("\n");
}

/** One line per check of the last run, as the description shows them. */
export function checkLines(checks: ChecksRun, settings: { commands: number; comments: boolean }): string[] {
  return [
    ...checks.results.map((result) => `${result.name}: ${result.passed ? "passed" : "failed"}`),
    ...(settings.commands === 0 ? ["The project sets no check command in `hum/config.yaml`."] : []),
    ...(settings.comments ? [] : ["The comment check is turned off in `hum/config.yaml`."]),
  ];
}

export interface Composed {
  item: string;
  builder: BuilderEvidence;
  commit: string;
  checks: string[];
  alwaysShown: string[];
  /** Undefined when the project leaves the AI disclosure out. */
  disclosure: string | undefined;
}

export function composeEvidence(input: Composed): Evidence {
  const { builder } = input;
  return {
    item: input.item,
    intent: builder.intent,
    commit: input.commit,
    proof: builder.proof,
    checks: input.checks,
    deviations: builder.deviations,
    risk: { ...builder.risk, alwaysShown: input.alwaysShown },
    aiDisclosure: input.disclosure,
    reviewFocus: builder.reviewFocus,
  };
}
