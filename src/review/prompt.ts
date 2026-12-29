// What a headless reviewer or checker is told. Its instructions are the `review` and `qa` skills'
// own text, so the tool it runs in needs no Hum installed (M2/TD-11). What follows them comes from
// the approved plan, git and what trusted people wrote, never from a stranger (M2/BR-14).

import type { ReviewDepth } from "../model/records.js";
import { type Explanation, findingLine } from "./comment.js";
import type { ReviewFinding } from "./result.js";

/** A skill's text without its frontmatter, which is for the tool that loads the skill. */
export function skillBody(skill: string): string {
  return skill.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
}

const VERDICT_SHAPE =
  '{ "id": "AC-1", "verdict": "passes" | "fails" | "cant-tell", "evidence": "<what you read or ran, and what it showed>" }';

export const REVIEW_SHAPE = [
  "{",
  `  "criteria": [${VERDICT_SHAPE}],`,
  '  "explanations": [{ "id": "E1", "accepted": true | false, "reason": "<why>" }],',
  '  "findings": [{ "file": "<path from the project\'s root>", "line": 12, "severity": "major" | "minor", "why": "<why it matters>" }]',
  "}",
].join("\n");

export const QA_SHAPE = ["{", `  "criteria": [${VERDICT_SHAPE}]`, "}"].join("\n");

const answerWith = (shape: string, rules: readonly string[]) => [
  "## Your answer",
  "",
  "End your last message with one JSON object in a `json` code block, and nothing after it:",
  "",
  "```json",
  shape,
  "```",
  "",
  ...rules,
];

const fenced = (text: string) => ["````text", text, "````"];

const DEPTH_MEANS: Record<ReviewDepth, string> = {
  light:
    "A light review: read the diff, and the code around it where a criterion or a finding depends on it. The change is small and touches nothing the project calls sensitive.",
  full: "A full review: read the diff, then follow each change into the code that calls it and the code it calls, and read the tests as closely as the code.",
};

export interface Contested {
  finding: ReviewFinding;
  /** The builder's reason for leaving it. */
  reason: string;
}

export interface ReviewPromptInput {
  /** The `review` skill's text. */
  skill: string;
  item: { id: string; title: string; criteria: readonly string[] };
  /** The item's part of the plan, as approved. */
  planSection: string;
  commit: string;
  /** The file in the checkout that holds the filtered diff, from the folder the reviewer runs in. */
  diffFile: string;
  depth: ReviewDepth;
  depthWhy: string;
  explanations: readonly Explanation[];
  /** The Deviations section of the evidence, where the explanations are. */
  deviations: string;
  contested: readonly Contested[];
}

export function reviewPrompt(input: ReviewPromptInput): string {
  const { item, explanations, contested } = input;
  return [
    skillBody(input.skill),
    "",
    "---",
    "",
    `# This review: ${item.id}, ${item.title}`,
    "",
    "The item, as its approved plan states it:",
    "",
    ...fenced(input.planSection),
    "",
    "## What changed",
    "",
    `The file \`${input.diffFile}\`, in the folder you run in, holds what the item's branch changes, as a diff. Read it first. It leaves out lockfiles, generated files, snapshots and vendored code, and names them at its end.`,
    `The folder is the branch as it stands at commit ${input.commit}. You can read any file in it. You can't change one, and nothing here depends on running a command.`,
    "",
    `## Depth: ${input.depth}`,
    "",
    `${DEPTH_MEANS[input.depth]} It is ${input.depth} because of ${input.depthWhy}.`,
    "",
    ...(explanations.length === 0
      ? []
      : [
          "## Explanations to rule on",
          "",
          "Hum's checks found these, and the builder's evidence explains each one. Accept an explanation when its reason holds: the behaviour a test covered is really gone, or a comment's citation is really needed. Refuse it otherwise.",
          "",
          ...explanations.map((each) => `- ${each.id}: ${each.about}`),
          "",
          "What the evidence says, under Deviations:",
          "",
          ...fenced(input.deviations),
          "",
        ]),
    ...(contested.length === 0
      ? []
      : [
          "## Contested findings",
          "",
          "An earlier review raised these, and the builder gave a reason instead of a fix. Raise one again only if its reason doesn't hold.",
          "",
          ...contested.flatMap(({ finding, reason }) => [
            `- ${findingLine(finding)}`,
            `  The builder's reason: ${reason}`,
          ]),
          "",
        ]),
    ...answerWith(REVIEW_SHAPE, [
      `Give one entry under \`criteria\` for each of ${item.criteria.join(", ")}, and no other.`,
      explanations.length === 0
        ? "Leave `explanations` empty: there is none to rule on."
        : `Give one entry under \`explanations\` for each of ${explanations.map((each) => each.id).join(", ")}.`,
      "Leave `findings` empty when you have none. A finding's `line` is where it starts in the file as the branch holds it.",
    ]),
    "",
  ].join("\n");
}

export interface QaPromptInput {
  /** The `qa` skill's text. */
  skill: string;
  item: { id: string; title: string; criteria: readonly string[] };
  planSection: string;
  commit: string;
  /** The files the item's branch changes, after the review filter. */
  changed: readonly string[];
  /** The project's own check commands, which show how it is run. */
  commands: ReadonlyArray<{ name: string; run: string }>;
}

export function qaPrompt(input: QaPromptInput): string {
  const { item } = input;
  return [
    skillBody(input.skill),
    "",
    "---",
    "",
    `# This QA pass: ${item.id}, ${item.title}`,
    "",
    "The item, as its approved plan states it:",
    "",
    ...fenced(input.planSection),
    "",
    "## What to run",
    "",
    `The folder you run in is the item's branch at commit ${input.commit}, with the project's dependencies as the builder left them.`,
    ...(input.commands.length === 0
      ? []
      : [
          "The project checks itself with these commands, which show how it is run:",
          "",
          ...input.commands.map((command) => `- ${command.name}: \`${command.run}\``),
        ]),
    "",
    "The item's branch changes these files:",
    "",
    ...(input.changed.length === 0 ? ["- none"] : input.changed.map((path) => `- \`${path}\``)),
    "",
    "Leave every file git tracks as it is, and make no commit: Hum throws away the verdicts of a pass that changed one.",
    "",
    ...answerWith(QA_SHAPE, [
      `Give one entry under \`criteria\` for each of ${item.criteria.join(", ")}, and no other.`,
    ]),
    "",
  ].join("\n");
}

/** Asks once more for an answer that couldn't be read, with the answer itself: nothing is reviewed twice. */
export function reformatPrompt(shape: string, answer: string, problems: readonly string[]): string {
  return [
    "The answer below is to be written again in the shape asked for. Change nothing of what it says: no verdict, no finding, no reason. Read no file and run no command.",
    "",
    "What is wrong with its shape:",
    "",
    ...problems.map((problem) => `- ${problem}`),
    "",
    "The shape, as one JSON object in a `json` code block with nothing after it:",
    "",
    "```json",
    shape,
    "```",
    "",
    "The answer:",
    "",
    ...fenced(answer),
    "",
  ].join("\n");
}
