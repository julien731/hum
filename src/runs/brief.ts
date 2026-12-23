// What an agent is told about an item. All of it comes from the approved plan, the run record, the
// pull request and trusted answers, never from a conversation (M2/BR-2).

import type { PullRequestState } from "../code-host/contract.js";
import type { AskedEscalation } from "../control-room/contract.js";
import type { Limits } from "../formats/config.js";
import { scanFences } from "../formats/markdown.js";
import type { Plan, WorkItem } from "../model/documents.js";
import type { RunItem, RunRecord } from "../model/records.js";
import { rulesTouching } from "../scheduler/footprint.js";
import { limitsText } from "./budget.js";
import { branchOf } from "./cache.js";

const RULES = {
  serial: "Items that change it run one after another.",
  "add-only": "Only add to it, and keep both sides when it conflicts.",
} as const;

const indent = (text: string, by = "  ") =>
  text
    .split("\n")
    .map((line) => (line === "" ? "" : `${by}${line}`))
    .join("\n");

/**
 * The item's part of the plan, as it was approved: its dependencies with their reasons, its
 * footprint, its acceptance criteria and its tests. Copied, not rebuilt, so that a criterion written
 * over several lines arrives whole.
 */
export function planSection(planText: string, item: WorkItem): string {
  const lines = scanFences(planText.replace(/\r\n/g, "\n").split("\n"));
  const start = lines.findIndex((line) => line.number === item.line);
  const next = lines.findIndex((line, index) => index > start && !line.inFence && line.text.startsWith("## "));
  return lines
    .slice(start + 1, next === -1 ? undefined : next)
    .map((line) => line.text)
    .join("\n")
    .trim();
}

export interface BriefInput {
  feature: string;
  plan: Plan;
  planText: string;
  item: WorkItem;
  limits: Limits;
}

export function renderBrief(input: BriefInput): string {
  const { feature, plan, planText, item, limits } = input;
  const rules = rulesTouching(item.footprint, plan.sharedFiles);
  const kind = item.type === "spike" ? "A spike" : "A build item";
  return [
    `${item.id}: ${item.title}`,
    `${kind} of ${feature}, built on the branch ${branchOf(item.id)}.`,
    "",
    `From ${plan.file}, as approved:`,
    "",
    indent(planSection(planText, item)),
    "",
    "Shared files its footprint touches",
    ...(rules.length === 0
      ? ["  none"]
      : rules.map((rule) => `  ${rule.path} (${rule.rule}): ${rule.reason} ${RULES[rule.rule]}`)),
    "",
    "Done means",
    item.type === "spike"
      ? "  The question is answered by a finding written into the plan or the spec through a pull request. The prototype is thrown away."
      : "  Every acceptance criterion has evidence, the project's checks and CI pass, and the final review leaves no major finding open. How to get there is yours to choose.",
    "",
    "Limits",
    `  ${limitsText(limits)}.`,
    "  At a limit Hum stops the item and asks a person. To stop and ask one yourself:",
    `    hum item block ${item.id} --reason "<why>" --question "<what to ask>"`,
    "  To file work you find outside this item, or a problem with Hum itself: hum report",
    "",
  ].join("\n");
}

const PULL_WORDS: Record<PullRequestState, string> = {
  draft: "a draft",
  ready: "marked ready for review",
  merged: "merged",
  closed: "closed without being merged",
};

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface StandingInput {
  run: RunRecord;
  item: RunItem;
  pullRequest: { number: number; state: PullRequestState } | undefined;
  /** The questions asked on the item, with the answers trusted people gave. */
  questions: readonly AskedEscalation[];
}

/** Where a started item stands, for a session that has nothing else to go on. */
export function renderStanding(input: StandingInput): string {
  const { run, item, pullRequest, questions } = input;
  const steps = item.steps.map((step) => {
    const who = [step.role, step.tool ?? "no agent tool", step.model ?? "model not reported"].join(", ");
    const when = step.endedAt === undefined ? `since ${step.startedAt}` : `from ${step.startedAt} to ${step.endedAt}`;
    return `    ${step.step}: ${who}, ${when}`;
  });
  const asked = questions.flatMap((question) => [
    `    Asked by ${question.by}:`,
    indent(question.question, "      "),
    ...(question.answers.length === 0
      ? ["    Not answered yet."]
      : question.answers.flatMap((answer) => [`    Answered by ${answer.by}:`, indent(answer.body, "      ")])),
  ]);
  return [
    "Where it stands",
    `  Run ${run.id}, started ${run.startedAt}.`,
    "  Steps",
    ...steps,
    `  Counted: ${count(item.localFixRounds, "local fix round")}, ${count(item.ciFixRounds, "CI fix round")}, ${count(item.reviewCycles, "review cycle")}.`,
    pullRequest === undefined
      ? "  Pull request: none yet."
      : `  Pull request: #${pullRequest.number}, ${PULL_WORDS[pullRequest.state]}.`,
    ...(item.outcome === "blocked" ? [`  Blocked: ${item.blockedReason ?? ""}`] : []),
    ...(asked.length === 0 ? [] : ["  Questions and answers", ...asked]),
    "",
  ].join("\n");
}
