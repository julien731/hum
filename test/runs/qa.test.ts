import { describe, expect, it } from "vitest";
import { answer, comments, fix, MAJOR, pushed, setSection, short } from "./reviewing.js";

const QA_OFF = (cwd: string) => setSection(cwd, "qa", "qa:\n  enabled: false\n");

describe("the QA pass of an item", () => {
  it("runs in the builder's tool on its strong-reasoning model, with write access, and records each verdict", async () => {
    const { r, clone, commit } = await pushed();
    clone.launcher.answer(() => {
      r.pass(6);
      return { outcome: "completed", text: answer(), durationMs: 360_000, costUsd: 1.25 };
    });
    r.pass(30);

    const result = await clone.qa("SL-1");

    expect(result).toEqual({
      ok: true,
      out: `QA pass of SL-1 on ${short(commit)}: passes
  Run by Claude Code with opus (strong-reasoning role).

Criteria
  ✓ AC-1 passes: AC-1: seen in list.ts.
  ✓ AC-2 passes: AC-2: seen in list.ts.

The QA pass passed. \`hum item review SL-1\` runs the review.
`,
      err: "",
      budget: expect.stringContaining("review cycles 0 of 2 (2 left) | spent $1.25 of $20.00"),
    });
    const [request] = clone.launcher.requests;
    expect(clone.launcher.requests).toHaveLength(1);
    expect(request).toMatchObject({
      tool: "claude-code",
      model: "opus",
      cwd: r.cwd,
      write: true,
      timeoutMs: 30 * 60_000,
    });
    expect(request?.prompt).toContain("# Check one item by running it");
    expect(request?.prompt).toContain("Edit no file git tracks, make no commit");
    expect(request?.prompt).toContain("- **AC-2.** Quantities with the same unit are added.");
    expect(request?.prompt).toContain("npm test");
    expect(request?.prompt).toContain("src/lists/list.ts");
    expect(request?.prompt).toContain(commit);
    // The QA pass is handed no diff, and leaves no comment: its verdicts go in the record.
    expect(clone.handed).toEqual([]);
    expect(comments(r)).toEqual([]);

    const { item } = await r.run();
    expect(item.qaPasses).toEqual([
      {
        commit,
        at: "2026-12-01T09:36:00Z",
        role: "strong-reasoning",
        tool: "claude-code",
        model: "opus",
        result: "passes",
        verdicts: [
          { criterion: "AC-1", verdict: "passes", evidence: "AC-1: seen in list.ts." },
          { criterion: "AC-2", verdict: "passes", evidence: "AC-2: seen in list.ts." },
        ],
      },
    ]);
    expect(item.steps.at(-1)).toEqual({
      step: "qa",
      role: "strong-reasoning",
      tool: "claude-code",
      model: "opus",
      startedAt: "2026-12-01T09:30:00Z",
      endedAt: "2026-12-01T09:36:00Z",
      costUsd: 1.25,
    });
    expect(item.reviewCycles).toBe(0);
  });

  it.each([
    ["codex", "codex", "gpt-5.5"],
    ["opencode", "opencode", "anthropic/claude-opus-5-5"],
    ["none", "claude-code", "opus"],
  ] as const)("runs what %s built in %s", async (builder, tool, model) => {
    const { clone } = await pushed({ builder });
    clone.launcher.answer(answer());

    await clone.qa("SL-1");

    expect(clone.launcher.requests[0]).toMatchObject({ tool, model, write: true });
  });

  it("points at the hand-over once the review has passed on the commit too", async () => {
    const { clone } = await pushed();
    clone.launcher.answer(answer(), answer());

    const review = await clone.review("SL-1");
    const qa = await clone.qa("SL-1");

    expect(review.out).toContain("The review passed. `hum item qa SL-1` runs the QA pass.\n");
    expect(qa.out).toContain("The QA pass passed. `hum item ready SL-1` hands the pull request to a person.\n");
  });

  it("throws its verdicts away when the run changed a file git tracks", async () => {
    const { r, clone, commit } = await pushed();
    clone.launcher.answer(() => {
      clone.modified.push("src/lists/list.ts", "package.json");
      return { outcome: "completed", text: answer(), durationMs: 0, costUsd: 0.5 };
    });

    const result = await clone.qa("SL-1");

    expect(result).toEqual({
      ok: false,
      out: "",
      err: `The QA pass of SL-1 gave no result.
The QA pass changed files git tracks, so what it ran wasn't ${short(commit)} as it was pushed, and its verdicts aren't recorded:
  src/lists/list.ts
  package.json
Put them back, then run \`hum item qa SL-1\` again.
`,
      budget: expect.stringContaining("spent $0.50 of $20.00"),
    });
    const { item } = await r.run();
    expect(item.qaPasses).toEqual([]);
    expect(item.steps.at(-1)).toMatchObject({ step: "qa", costUsd: 0.5 });
    // The answer isn't asked for again: nothing it says could count.
    expect(clone.launcher.requests).toHaveLength(1);
  });

  it("throws its verdicts away when the run moved the branch", async () => {
    const { r, clone, commit } = await pushed();
    clone.launcher.answer(() => {
      clone.commit({ "src/lists/list.ts": "export const add = () => 7;\n" });
      return answer();
    });

    const committed = await clone.qa("SL-1");

    expect(committed.err).toBe(
      `The QA pass of SL-1 gave no result.\nThe QA pass moved the checkout off ${short(commit)}, so its verdicts aren't recorded. Put the branch back on that commit, then run \`hum item qa SL-1\` again.\n`,
    );
    expect((await r.run()).item.qaPasses).toEqual([]);

    // The same holds for a run that left the branch, whatever it answered.
    const again = await pushed();
    again.clone.launcher.answer(() => {
      again.clone.checkout("main");
      return "No JSON here.";
    });
    expect((await again.clone.qa("SL-1")).err).toContain("The QA pass moved the checkout off");
    expect(again.clone.launcher.requests).toHaveLength(1);
  });

  it("fails when a criterion fails as it is run, and says where it differs from the review", async () => {
    const { r, clone, commit } = await pushed();
    clone.launcher.answer(answer(), answer({ verdicts: { "AC-2": "fails" } }));
    await clone.review("SL-1");

    const result = await clone.qa("SL-1");

    expect(result.ok).toBe(false);
    expect(result.out).toBe(`QA pass of SL-1 on ${short(commit)}: fails
  Run by Claude Code with opus (strong-reasoning role).

Criteria
  ✓ AC-1 passes: AC-1: seen in list.ts.
  ✗ AC-2 fails: AC-2: seen in list.ts.

Where the review and the QA pass disagree
  AC-2: the review says it passes, the QA pass says it fails: AC-2: seen in list.ts.
`);
    expect(result.err).toBe(
      `The QA pass didn't pass on ${short(commit)}: AC-2 failed when run. Fix what it shows, then check, push, review and run it again.\n`,
    );
    expect((await r.run()).item.qaPasses).toMatchObject([{ commit, result: "fails" }]);
    expect((await r.clone().start("SL-1")).out).toContain(
      `  QA pass: fails on ${short(commit)}.\n    AC-2 fails: AC-2: seen in list.ts.\n`,
    );
  });

  it("passes with a criterion it couldn't run, and keeps a line of each verdict's evidence", async () => {
    const { r, clone } = await pushed();
    const long = `It printed\n${"a line of output ".repeat(40)}`;
    clone.launcher.answer(
      `\`\`\`json\n${JSON.stringify({
        criteria: [
          { id: "AC-2", verdict: "cant-tell", evidence: "It needs a database this machine doesn't have." },
          { id: "AC-1", verdict: "passes", evidence: long },
        ],
      })}\n\`\`\``,
    );

    const result = await clone.qa("SL-1");

    expect(result.ok).toBe(true);
    expect(result.out).toContain("  ? AC-2 can't tell: It needs a database this machine doesn't have.\n");
    const verdicts = (await r.run()).item.qaPasses[0]?.verdicts ?? [];
    expect(verdicts.map((each) => each.criterion)).toEqual(["AC-1", "AC-2"]);
    expect(verdicts[0]?.evidence).toHaveLength(400);
    expect(verdicts[0]?.evidence).toMatch(/^It printed a line of output .*…$/);
  });

  it("runs again on the same commit after it failed, and not after it passed", async () => {
    const { r, clone, commit } = await pushed();
    clone.launcher.answer(answer({ verdicts: { "AC-1": "fails" } }), answer());

    await clone.qa("SL-1");
    const second = await clone.qa("SL-1");
    const third = await clone.qa("SL-1");

    expect(second.ok).toBe(true);
    expect(third.err).toBe(`The QA pass already passed on ${short(commit)}.\n`);
    expect(clone.launcher.requests).toHaveLength(2);
    const { item } = await r.run();
    expect(item.steps.filter((step) => step.step === "qa")).toHaveLength(2);
    expect(item.qaPasses.map((pass) => [pass.commit, pass.result])).toEqual([
      [commit, "fails"],
      [commit, "passes"],
    ]);
  });

  it("is refused until CI has passed on the commit the checkout is on", async () => {
    const { clone, commit } = await pushed();
    const later = clone.commit({ "src/lists/list.ts": "export const add = () => 1;\n" });

    expect((await clone.qa("SL-1")).err).toBe(
      `This checkout is on ${short(later)}, and SL-1's pull request #5 holds ${short(commit)}. Run \`hum item push SL-1\` first.\n`,
    );
    expect(clone.launcher.requests).toEqual([]);
  });

  it("has nothing to run in a project that turned it off", async () => {
    const { r, clone } = await pushed({ prepare: QA_OFF });
    clone.launcher.answer(answer());

    const result = await clone.qa("SL-1");
    const review = await clone.review("SL-1");

    expect(result).toEqual({
      ok: true,
      out: "The QA pass is turned off for this project (`qa.enabled: false` in hum/config.yaml): there is nothing to run.\n",
      err: "",
      budget: expect.stringContaining("Budget for SL-1"),
    });
    expect(review.out).toContain("The review passed. `hum item ready SL-1` hands the pull request to a person.\n");
    expect(clone.launcher.requests).toHaveLength(1);
    expect((await r.run()).item.qaPasses).toEqual([]);
  });

  it("takes the time the project gives it", async () => {
    const { clone } = await pushed({ prepare: (cwd) => setSection(cwd, "qa", "qa:\n  timeout_minutes: 5\n") });
    clone.launcher.answer({ outcome: "timed-out", durationMs: 5 * 60_000 });

    const result = await clone.qa("SL-1");

    expect(clone.launcher.requests[0]?.timeoutMs).toBe(5 * 60_000);
    expect(result.err).toBe(
      "The QA pass of SL-1 gave no result.\nClaude Code was stopped after 5 minutes: a run gets 5 (`qa.timeout_minutes` in hum/config.yaml), and no more than the run time the item has left.\n",
    );
  });

  it("asks once more for an answer it can't read, then gives up without a verdict", async () => {
    const { r, clone } = await pushed();
    clone.launcher.answer("All good.", answer({ verdicts: { "AC-9": "passes" } }), "All good.", answer());

    const failed = await clone.qa("SL-1");
    const passed = await clone.qa("SL-1");

    expect(failed.err).toBe(
      "The QA pass of SL-1 gave no result.\nClaude Code's answer couldn't be read, asked twice:\n  It gives a verdict for AC-9, which isn't asked.\n",
    );
    expect(passed.ok).toBe(true);
    expect(clone.launcher.requests.map((request) => request.write)).toEqual([true, false, true, false]);
    expect((await r.run()).item.qaPasses.map((pass) => pass.result)).toEqual(["passes"]);
  });

  it("refuses when no installed tool has a model for it, and stops an item whose time ran out", async () => {
    const { r, clone } = await pushed();
    clone.launcher.tools = [];

    expect((await clone.qa("SL-1")).err).toBe(
      "No agent tool on this machine can run the QA pass: it takes one that is installed and has a model for the `strong-reasoning` role, under `roles` in hum/config.yaml.\n",
    );

    r.pass(5 * 60);
    expect((await clone.qa("SL-1")).err).toContain("SL-1 reached its limit of 4h of run time. It is blocked");
    expect(clone.launcher.requests).toEqual([]);
  });

  it("says nothing of a disagreement with a review of another commit", async () => {
    const { r, clone } = await pushed();
    clone.launcher.answer(answer({ findings: [MAJOR], verdicts: { "AC-1": "fails" } }), answer());
    await clone.review("SL-1");
    await fix(r, clone, 1);

    const result = await clone.qa("SL-1");

    expect(result.ok).toBe(true);
    expect(result.out).not.toContain("disagree");
  });

  it("keeps the review that was recorded while it ran", async () => {
    const { r, clone } = await pushed();
    clone.launcher.answer(async () => {
      await clone.review("SL-1");
      return answer();
    }, answer());

    const result = await clone.qa("SL-1");

    expect(result.ok).toBe(true);
    expect(result.budget).toContain("review cycles 1 of 2 (1 left)");
    const { item } = await r.run();
    expect(item.reviews).toHaveLength(1);
    expect(item.qaPasses).toHaveLength(1);
    expect(item.steps.map((step) => step.step)).toEqual(["build", "review", "qa"]);
    expect((await clone.ready("SL-1")).ok).toBe(true);
  });

  it("is kept by the review it was recorded during", async () => {
    const { r, clone } = await pushed();
    clone.launcher.answer(async () => {
      await clone.qa("SL-1");
      return answer();
    }, answer());

    const result = await clone.review("SL-1");

    expect(result.ok).toBe(true);
    expect(result.out).toContain("`hum item ready SL-1` hands the pull request to a person.");
    const { item } = await r.run();
    expect(item.reviews).toHaveLength(1);
    expect(item.qaPasses).toHaveLength(1);
    expect(item.steps.map((step) => step.step)).toEqual(["build", "qa", "review"]);
    expect((await clone.ready("SL-1")).ok).toBe(true);
  });
});
