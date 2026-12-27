import { describe, expect, it } from "vitest";
import { LABELS } from "../../src/control-room/contract.js";
import { parseEvidence } from "../../src/formats/evidence.js";
import { NOT_INDEPENDENT, type PostedReview, readReviews } from "../../src/review/comment.js";
import { WAITED_ON_REVIEW } from "../../src/runs/record.js";
import { type Answered, answer, comments, fix, MAJOR, MINOR, PULL, pushed, setSection, short } from "./reviewing.js";
import type { Rig } from "./rig.js";

const pull = (r: Rig) => r.github.pull(PULL);
const verified = async (r: Rig) => ((await r.record("SL-1")) as { verified?: string[] }).verified;

/** SL-1 with a review and a QA pass on its one commit. */
async function judged(options: Parameters<typeof pushed>[0] = {}, review: Answered = {}, qa: Answered = {}) {
  const made = await pushed(options);
  made.clone.launcher.answer(answer(review), answer(qa));
  await made.clone.review("SL-1");
  await made.clone.qa("SL-1");
  return made;
}

describe("handing an item to a person", () => {
  it("is refused until the review and the QA pass have run, and says each step that is missing", async () => {
    const { r, clone, commit } = await pushed();

    const result = await clone.ready("SL-1");

    expect(result.ok).toBe(false);
    expect(result.err).toBe(`SL-1 isn't ready for a person. Its pull request #5 holds ${short(commit)}, and:
  it has no review: \`hum item review SL-1\`
  it has no QA pass: \`hum item qa SL-1\`
`);
    expect(pull(r).draft).toBe(true);
    expect(r.labels("SL-1")).not.toContain(LABELS.inReview);
  });

  it("is refused before the item has a pull request", async () => {
    const { r } = await pushed();
    const other = r.clone();
    await other.start("SL-3");

    expect((await other.ready("SL-3")).err).toBe("SL-3 has no pull request yet. `hum item push SL-3` opens it.\n");
  });

  it("is refused when the pull request holds a newer commit than the one that was reviewed", async () => {
    const { r, clone, commit } = await judged();
    const head = await fix(r, clone, 1);

    const result = await clone.ready("SL-1");

    expect(result.err).toBe(`SL-1 isn't ready for a person. Its pull request #5 holds ${short(head)}, and:
  the review ran on ${short(commit)}, and the commit has changed since: \`hum item review SL-1\`
  the QA pass ran on ${short(commit)}, and the commit has changed since: \`hum item qa SL-1\`
`);
    expect(pull(r).draft).toBe(true);
    expect(pull(r).body).not.toContain("## Review");
    expect(await verified(r)).toEqual([]);
  });

  it("is refused when the review or the QA pass didn't pass", async () => {
    const { r, clone, commit } = await judged({}, { findings: [MAJOR] }, { verdicts: { "AC-1": "fails" } });

    const result = await clone.ready("SL-1");

    expect(result.err).toBe(`SL-1 isn't ready for a person. Its pull request #5 holds ${short(commit)}, and:
  the review didn't pass on it, in cycle 1: fix what it found, then \`hum item review SL-1\`
  the QA pass didn't pass on it: fix what it showed, then \`hum item qa SL-1\`
`);
    expect(pull(r).draft).toBe(true);
  });

  it("is refused when a commit reached the pull request without its checks and CI", async () => {
    const { r, clone } = await judged();
    const head = clone.commit({ "src/lists/list.ts": "export const add = () => 9;\n" });
    r.github.push("hum/SL-1", head);

    const result = await clone.ready("SL-1");

    expect(result.err).toContain(`Its pull request #5 holds ${short(head)}, and:
  the checks haven't passed on it: \`hum item check SL-1\`
  CI hasn't passed on it: \`hum item push SL-1\`
  the review ran on`);
  });

  it("writes the verdicts into the evidence, marks the criteria verified and the pull request ready", async () => {
    const { r, clone, commit } = await judged({}, { findings: [MINOR] });
    r.pass(45);

    const result = await clone.ready("SL-1");

    expect(result).toEqual({
      ok: true,
      out: `SL-1 is ready for a person: pull request #5 is marked ready for review.
  The checks, CI, the review and the QA pass passed on ${short(commit)}, and its evidence says so.
A person accepts it by merging. Hum never merges.
`,
      err: "",
      budget: expect.stringContaining("time 45m of 4h"),
    });
    expect(pull(r)).toMatchObject({ draft: false, state: "open" });
    expect(pull(r).body).toBe(`<!-- hum:evidence item=SL-1 -->

## Intent

Lets a cook build a list from recipes.

## Proof

**Commit:** ${commit}

- AC-1: covered by \`npm test\`.
- AC-2: covered by \`npm test\`.

### Checks

- Tests: passed
- Lint: passed
- The guard on tests: passed
- The comment check: passed

## Deviations

None.

## Risk

**Level:** low

Touches only the list.

## Review

**Commit:** ${commit}

The final review passed in cycle 1, as a light review of 1 changed line. The QA pass passed.

| Criterion | Review | QA pass |
|---|---|---|
| AC-1 | passes | passes |
| AC-2 | passes | passes |

Minor findings, which don't fail the review:

- F1 (minor) \`src/lists/list.ts:1\`: The name is vague.

## AI disclosure

Built by Claude Code with opus (strong-reasoning role). Reviewed by Codex CLI with gpt-5.5 (different-family role). QA pass by Claude Code with opus (strong-reasoning role).

## Where to look

\`src/lists/list.ts\`.
`);
    expect(await verified(r)).toEqual(["AC-1", "AC-2"]);
    expect(r.labels("SL-1")).toEqual([LABELS.inReview]);
    const { run, item } = await r.run();
    expect(run.endedAt).toBeUndefined();
    expect(item.outcome).toBeUndefined();
    expect(item.endedAt).toBe("2026-12-01T09:45:00Z");
    expect(item.steps.every((step) => step.endedAt !== undefined)).toBe(true);
  });

  it("stops the clock while a person reviews, and takes the item back when they ask for a change", async () => {
    const { r, clone } = await judged();
    r.pass(30);
    await clone.ready("SL-1");
    r.pass(3 * 24 * 60);

    const waiting = await clone.budget("SL-1");
    const resumed = await clone.start("SL-1");
    r.pass(10);
    const later = await clone.budget("SL-1");

    expect(waiting.budget).toContain("time 30m of 4h (3h 30m left)");
    expect(resumed.ok).toBe(true);
    expect(later.budget).toContain("time 40m of 4h (3h 20m left)");
    const { item } = await r.run();
    expect(item.endedAt).toBeUndefined();
    expect(item.outcome).toBeUndefined();
    expect(item.blocks).toEqual([
      { from: "2026-12-01T09:30:00Z", to: "2026-12-04T09:30:00Z", reason: WAITED_ON_REVIEW },
    ]);
    expect(item.steps.at(-1)).toMatchObject({ step: "build", startedAt: "2026-12-04T09:30:00Z" });
  });

  it("refuses every other step while the item waits on a person, until it is taken back", async () => {
    const { r, clone } = await judged();
    r.pass(30);
    await clone.ready("SL-1");
    r.pass(60);

    const refused = [
      await clone.check("SL-1"),
      await clone.push("SL-1"),
      await clone.review("SL-1"),
      await clone.qa("SL-1"),
      await clone.contest("SL-1", "F1", "It comes with SL-2."),
      await clone.block("SL-1", { reason: "The API is down." }),
      await clone.count("SL-1", "review-cycles"),
    ];

    for (const result of refused) {
      expect(result.ok).toBe(false);
      expect(result.err).toBe(
        "SL-1 was handed to a person, and waits for their review. `hum item start SL-1` takes it back when they ask for a change.\n",
      );
      expect(result.budget).toContain("time 30m of 4h (3h 30m left)");
    }
    expect(clone.launcher.requests).toHaveLength(2);
    const { item } = await r.run();
    expect(item.outcome).toBeUndefined();
    expect(item).toMatchObject({ reviewCycles: 1, blocks: [] });
    expect(r.labels("SL-1")).toEqual([LABELS.inReview]);

    await clone.start("SL-1");

    expect((await clone.check("SL-1")).ok).toBe(true);
  });

  it("counts none of the wait when the item is handed over a second time", async () => {
    const { r, clone } = await judged();
    r.pass(30);
    await clone.ready("SL-1");
    r.pass(3 * 24 * 60);

    const again = await clone.ready("SL-1");
    const waiting = await clone.budget("SL-1");
    await clone.start("SL-1");
    r.pass(10);
    const later = await clone.budget("SL-1");

    expect(again.ok).toBe(true);
    expect(again.budget).toContain("time 30m of 4h (3h 30m left)");
    expect(waiting.budget).toContain("time 30m of 4h (3h 30m left)");
    expect(later.budget).toContain("time 40m of 4h (3h 20m left)");
    expect((await r.run()).item.blocks).toEqual([
      { from: "2026-12-01T09:30:00Z", to: "2026-12-04T09:30:00Z", reason: WAITED_ON_REVIEW },
    ]);
  });

  it("says in the evidence, and on the way out, that a review was not independent", async () => {
    const made = await pushed();
    made.clone.launcher.tools = ["claude-code"];
    made.clone.launcher.answer(answer(), answer());
    await made.clone.review("SL-1");
    await made.clone.qa("SL-1");

    const result = await made.clone.ready("SL-1");

    expect(result.out).toContain("  The review was not independent, and the evidence says that too.\n");
    expect(pull(made.r).body).toContain(
      `The final review passed in cycle 1, as a light review of 1 changed line. The QA pass passed.\n\n${NOT_INDEPENDENT}\n`,
    );
    expect(pull(made.r).body).toContain(
      "Reviewed by Claude Code with opus (strong-reasoning role). QA pass by Claude Code with opus (strong-reasoning role).",
    );
    expect((await made.r.run()).item.reviews[0]?.independent).toBe(false);
  });

  it("lists under Where to look the criteria the review and the QA pass disagree on", async () => {
    const { r, clone } = await judged({}, {}, { verdicts: { "AC-2": "cant-tell" } });

    const result = await clone.ready("SL-1");

    expect(result.ok).toBe(true);
    expect(result.out).toContain(`  Where to look names what the review and the QA pass disagree on:
    AC-2: the review says it passes, the QA pass couldn't tell: AC-2: seen in list.ts.
`);
    expect(pull(r).body).toContain(`## Where to look

\`src/lists/list.ts\`.

### Review and QA disagree

- AC-2: the review says it passes, the QA pass couldn't tell: AC-2: seen in list.ts.
`);
    expect(pull(r).body).toContain("| AC-2 | passes | can't tell |");
    const parsed = parseEvidence(pull(r).body);
    expect(parsed.ok && parsed.evidence.reviewFocus).toBe("`src/lists/list.ts`.");
  });

  it("needs no QA pass in a project that turned it off, and says so in the evidence", async () => {
    const { r, clone, commit } = await pushed({ prepare: (cwd) => setSection(cwd, "qa", "qa:\n  enabled: false\n") });
    clone.launcher.answer(answer());
    await clone.review("SL-1");

    const result = await clone.ready("SL-1");

    expect(result.out).toContain(
      `  The checks, CI, the review passed on ${short(commit)}, and its evidence says so.\n`,
    );
    expect(
      pull(r).body,
    ).toContain(`The final review passed in cycle 1, as a light review of 1 changed line. The project runs no QA pass.

| Criterion | Review |
|---|---|
| AC-1 | passes |
| AC-2 | passes |
`);
    expect(pull(r).draft).toBe(false);
  });

  it("leaves the AI disclosure out when the project does", async () => {
    const { r, clone } = await judged({
      prepare: (cwd) => setSection(cwd, "evidence", "evidence:\n  ai_disclosure: false\n"),
    });

    await clone.ready("SL-1");

    expect(pull(r).body).toContain("## Review\n");
    expect(pull(r).body).not.toContain("## AI disclosure");
    expect(pull(r).body).not.toContain("Codex");
  });

  it("doesn't count a passing review an outsider copied onto the pull request", async () => {
    const { r, clone, commit } = await judged({}, { findings: [MAJOR] });
    const real = readReviews(
      comments(r).map((comment) => comment.body),
      "SL-1",
    )[0] as PostedReview;
    const copied: PostedReview = { ...real, cycle: 2, result: "passes", findings: [] };
    await r.github
      .as("mallory")
      .createComment(PULL, `<!-- hum:review ${JSON.stringify(copied)} -->\n## Review of SL-1`);

    const result = await clone.ready("SL-1");

    expect(result.err).toBe(`SL-1 isn't ready for a person. Its pull request #5 holds ${short(commit)}, and:
  the review didn't pass on it, in cycle 1: fix what it found, then \`hum item review SL-1\`
`);
    expect(pull(r).draft).toBe(true);
    expect(await verified(r)).toEqual([]);
  });

  it("asks for the evidence again when the description can no longer be read as the item's", async () => {
    const { r, clone } = await judged();
    await r.github.as("olive").updatePull(PULL, { body: pull(r).body.replace("**Level:** low\n\n", "") });

    const result = await clone.ready("SL-1");

    expect(result.ok).toBe(false);
    expect(result.err).toBe(
      'The description of pull request #5 can\'t be read as SL-1\'s evidence: The Risk section must start with "**Level:** low", "medium" or "high". Write it again with `hum item push SL-1 --evidence <file>`.\n',
    );
    expect(pull(r).draft).toBe(true);
  });

  it("writes nothing twice when it is asked again, and drops the Review section when a fix is pushed", async () => {
    const { r, clone } = await judged();
    await clone.ready("SL-1");
    const body = pull(r).body;

    const again = await clone.ready("SL-1");

    expect(again.ok).toBe(true);
    expect(pull(r).body).toBe(body);

    await clone.start("SL-1");
    const head = await fix(r, clone, 1);

    expect(pull(r).body).not.toContain("## Review");
    expect(pull(r).body).toContain(`**Commit:** ${head}`);
    expect((await clone.ready("SL-1")).err).toContain(`the review ran on`);
  });
});
