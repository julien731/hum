import { describe, expect, it } from "vitest";
import {
  QA_SHAPE,
  qaPrompt,
  REVIEW_SHAPE,
  type ReviewPromptInput,
  reformatPrompt,
  reviewPrompt,
  skillBody,
} from "../../src/review/prompt.js";

const SKILL = [
  "---",
  "name: review",
  "description: Reviews one work item.",
  "---",
  "",
  "# Review one item",
  "",
  "Judge what is there.",
  "",
].join("\n");

const COMMIT = "3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c";

const planSection = [
  "### SL-2: Tick items off",
  "",
  "- AC-1: A tick is saved.",
  "- AC-2: Clearing takes the ticked items only.",
].join("\n");

const input: ReviewPromptInput = {
  skill: SKILL,
  item: { id: "SL-2", title: "Tick items off", criteria: ["AC-1", "AC-2"] },
  planSection,
  commit: COMMIT,
  diffFile: ".hum-review.diff",
  depth: "light",
  depthWhy: "48 changed lines, none on a sensitive path",
  explanations: [],
  deviations: "None.",
  contested: [],
};

describe("a skill's text for a headless run", () => {
  it("comes without the frontmatter, which is for the tool that loads the skill", () => {
    expect(skillBody(SKILL)).toBe("# Review one item\n\nJudge what is there.");
  });

  it("is left whole when it has no frontmatter, even with a rule further down", () => {
    expect(skillBody("# Review\n\n---\nname: review\n---\n")).toBe("# Review\n\n---\nname: review\n---");
  });
});

describe("what a reviewer is told", () => {
  it("is the skill's text, then the item as the plan states it, the diff's file, the depth and the answer's shape", () => {
    expect(reviewPrompt(input)).toBe(
      [
        "# Review one item",
        "",
        "Judge what is there.",
        "",
        "---",
        "",
        "# This review: SL-2, Tick items off",
        "",
        "The item, as its approved plan states it:",
        "",
        "````text",
        planSection,
        "````",
        "",
        "## What changed",
        "",
        "The file `.hum-review.diff`, in the folder you run in, holds what the item's branch changes, as a diff. Read it first. It leaves out lockfiles, generated files, snapshots and vendored code, and names them at its end.",
        `The folder is the branch as it stands at commit ${COMMIT}. You can read any file in it. You can't change one, and nothing here depends on running a command.`,
        "",
        "## Depth: light",
        "",
        "A light review: read the diff, and the code around it where a criterion or a finding depends on it. The change is small and touches nothing the project calls sensitive. It is light because of 48 changed lines, none on a sensitive path.",
        "",
        "## Your answer",
        "",
        "End your last message with one JSON object in a `json` code block, and nothing after it:",
        "",
        "```json",
        REVIEW_SHAPE,
        "```",
        "",
        "Give one entry under `criteria` for each of AC-1, AC-2, and no other.",
        "Leave `explanations` empty: there is none to rule on.",
        "Leave `findings` empty when you have none. A finding's `line` is where it starts in the file as the branch holds it.",
        "",
      ].join("\n"),
    );
  });

  it("says what a full review reads, and why this one is full", () => {
    const text = reviewPrompt({
      ...input,
      depth: "full",
      depthWhy: "it changes `db/migrations/004.sql`, a sensitive path",
    });

    expect(text).toContain("## Depth: full\n\nA full review: read the diff, then follow each change");
    expect(text).toContain("It is full because of it changes `db/migrations/004.sql`, a sensitive path.");
    expect(text).not.toContain("A light review");
  });

  it("lists the explanations to rule on by their IDs, with what the evidence says of them", () => {
    const text = reviewPrompt({
      ...input,
      explanations: [
        { id: "E1", about: 'The test "sorts by aisle" is gone from `src/lists/list.test.ts`' },
        { id: "E2", about: "`src/lists/tick.ts:4` cites AC-1" },
      ],
      deviations: '- `src/lists/list.test.ts`: "sorts by aisle" went with the sort.',
    });

    expect(text).toContain(
      [
        "## Explanations to rule on",
        "",
        "Hum's checks found these, and the builder's evidence explains each one. Accept an explanation when its reason holds: the behaviour a test covered is really gone, or a comment's citation is really needed. Refuse it otherwise.",
        "",
        '- E1: The test "sorts by aisle" is gone from `src/lists/list.test.ts`',
        "- E2: `src/lists/tick.ts:4` cites AC-1",
        "",
        "What the evidence says, under Deviations:",
        "",
        "````text",
        '- `src/lists/list.test.ts`: "sorts by aisle" went with the sort.',
        "````",
        "",
        "## Your answer",
      ].join("\n"),
    );
    expect(text).toContain("Give one entry under `explanations` for each of E1, E2.");
    expect(text).not.toContain("there is none to rule on");
  });

  it("leaves the deviations out when there is nothing to rule on", () => {
    const text = reviewPrompt({ ...input, deviations: "We also renamed the screen." });

    expect(text).not.toContain("Explanations to rule on");
    expect(text).not.toContain("We also renamed the screen.");
  });

  it("passes on the findings the builder contested, each with its reason", () => {
    const text = reviewPrompt({
      ...input,
      contested: [
        {
          finding: { id: "F1", file: "src/lists/clear.ts", line: 8, severity: "major", why: "No `where ticked`." },
          reason: "The plan clears the whole list: see AC-2's last sentence.",
        },
        {
          finding: {
            id: "F3",
            file: "src/lists/tick.ts",
            line: 30,
            severity: "major",
            why: "No test of the empty list.",
          },
          reason: "`tick.test.ts:44` is that test.",
        },
      ],
    });

    expect(text).toContain(
      [
        "## Contested findings",
        "",
        "An earlier review raised these, and the builder gave a reason instead of a fix. Raise one again only if its reason doesn't hold.",
        "",
        "- F1 (major) `src/lists/clear.ts:8`: No `where ticked`.",
        "  The builder's reason: The plan clears the whole list: see AC-2's last sentence.",
        "- F3 (major) `src/lists/tick.ts:30`: No test of the empty list.",
        "  The builder's reason: `tick.test.ts:44` is that test.",
        "",
        "## Your answer",
      ].join("\n"),
    );
    expect(reviewPrompt(input)).not.toContain("Contested findings");
  });

  it("asks for an answer of the shape the review is read in", () => {
    expect(REVIEW_SHAPE).toBe(
      [
        "{",
        '  "criteria": [{ "id": "AC-1", "verdict": "passes" | "fails" | "cant-tell", "evidence": "<what you read or ran, and what it showed>" }],',
        '  "explanations": [{ "id": "E1", "accepted": true | false, "reason": "<why>" }],',
        '  "findings": [{ "file": "<path from the project\'s root>", "line": 12, "severity": "major" | "minor", "why": "<why it matters>" }]',
        "}",
      ].join("\n"),
    );
  });
});

describe("what a checker is told", () => {
  const qa = {
    skill: SKILL.replace("name: review", "name: qa").replace("# Review one item", "# Check one item by running it"),
    item: input.item,
    planSection,
    commit: COMMIT,
    changed: ["src/lists/tick.ts", "src/lists/tick.test.ts"],
    commands: [
      { name: "Tests", run: "npm test" },
      { name: "Lint", run: "npm run lint" },
    ],
  };

  it("is the skill's text, then the item, how the project is run, what changed and the answer's shape", () => {
    expect(qaPrompt(qa)).toBe(
      [
        "# Check one item by running it",
        "",
        "Judge what is there.",
        "",
        "---",
        "",
        "# This QA pass: SL-2, Tick items off",
        "",
        "The item, as its approved plan states it:",
        "",
        "````text",
        planSection,
        "````",
        "",
        "## What to run",
        "",
        `The folder you run in is the item's branch at commit ${COMMIT}, with the project's dependencies as the builder left them.`,
        "The project checks itself with these commands, which show how it is run:",
        "",
        "- Tests: `npm test`",
        "- Lint: `npm run lint`",
        "",
        "The item's branch changes these files:",
        "",
        "- `src/lists/tick.ts`",
        "- `src/lists/tick.test.ts`",
        "",
        "Leave every file git tracks as it is, and make no commit: Hum throws away the verdicts of a pass that changed one.",
        "",
        "## Your answer",
        "",
        "End your last message with one JSON object in a `json` code block, and nothing after it:",
        "",
        "```json",
        QA_SHAPE,
        "```",
        "",
        "Give one entry under `criteria` for each of AC-1, AC-2, and no other.",
        "",
      ].join("\n"),
    );
  });

  it("says so when the project has no check command, or the branch changes no file a reviewer reads", () => {
    const text = qaPrompt({ ...qa, commands: [], changed: [] });

    expect(text).not.toContain("The project checks itself");
    expect(text).toContain(
      "as the builder left them.\n\nThe item's branch changes these files:\n\n- none\n\nLeave every file",
    );
  });

  it("asks for verdicts only", () => {
    expect(QA_SHAPE).toBe(
      [
        "{",
        '  "criteria": [{ "id": "AC-1", "verdict": "passes" | "fails" | "cant-tell", "evidence": "<what you read or ran, and what it showed>" }]',
        "}",
      ].join("\n"),
    );
  });
});

describe("asking again for an answer that couldn't be read", () => {
  it("hands back the answer and what is wrong with its shape, and asks for nothing new", () => {
    const answer = 'AC-1 passes: I read `src/lists/tick.ts`.\n\n```json\n{ "criteria": [ }\n```';

    expect(
      reformatPrompt(QA_SHAPE, answer, ["The answer holds no JSON object.", "It gives no verdict for AC-2."]),
    ).toBe(
      [
        "The answer below is to be written again in the shape asked for. Change nothing of what it says: no verdict, no finding, no reason. Read no file and run no command.",
        "",
        "What is wrong with its shape:",
        "",
        "- The answer holds no JSON object.",
        "- It gives no verdict for AC-2.",
        "",
        "The shape, as one JSON object in a `json` code block with nothing after it:",
        "",
        "```json",
        QA_SHAPE,
        "```",
        "",
        "The answer:",
        "",
        "````text",
        answer,
        "````",
        "",
      ].join("\n"),
    );
  });
});
