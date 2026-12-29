import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeBudgetCommand } from "../../src/cli/budget.js";
import type { Command } from "../../src/cli/io.js";
import { makeItemCommand } from "../../src/cli/item.js";
import { makeReportCommand } from "../../src/cli/report.js";
import { isDiscovered, LABELS } from "../../src/control-room/contract.js";
import { DEFAULT_LIMITS } from "../../src/formats/config.js";
import { writeCachedItem, writeMark } from "../../src/runs/cache.js";
import { hooksWarning } from "../../src/runs/session.js";
import { readTrusted } from "../../src/trust/trust.js";
import { bufferIo } from "../helpers.js";
import { answer, MAJOR, pushed, short } from "../runs/reviewing.js";
import { type Clone, ISSUES, rig, written } from "../runs/rig.js";
import { rewrite } from "./checkout.js";

async function run(command: Command, args: string[]) {
  const io = bufferIo();
  const code = await command.run(args, io);
  return { code, stdout: io.stdout, stderr: io.stderr };
}

const item = (clone: Clone, ...args: string[]) => run(makeItemCommand(clone.env), args);
const budget = (clone: Clone, ...args: string[]) => run(makeBudgetCommand(clone.env), args);
const report = (clone: Clone, ...args: string[]) => run(makeReportCommand(clone.env), args);

const BUDGET =
  "Budget for SL-1: time 0m of 4h (4h left) | local fix rounds 0 of 2 (2 left) | CI fix rounds 0 of 2 (2 left) | review cycles 0 of 2 (2 left) | spending not measured\n";
const ITEM_USAGE = `Usage:
  hum item start <ID>                                                Start a ready item, or carry on with one that is started
  hum item check <ID> [--evidence <file>]                            Run the project's checks, the guard on tests and the comment check on the last commit
  hum item push <ID> [--evidence <file>] [--wait <minutes>]          Push a commit whose checks passed, open or update the draft pull request, wait for CI
  hum item review <ID>                                               Have the commit CI passed on reviewed, by another family of models when one is there
  hum item contest <ID> --finding <F1> --reason "<why>"              Answer a major finding of the last review with a reason instead of a fix
  hum item qa <ID>                                                   Run the QA pass: check each acceptance criterion by running the result
  hum item ready <ID>                                                Hand the pull request to a person, once the review and the QA pass have passed
  hum item block <ID> --reason "<why>" [--question "<what to ask>"]  Stop an item and ask a person
`;

describe("hum item", () => {
  it("starts an item: the brief, then the budget line last", async () => {
    const r = await rig();

    const started = await item(r.main, "start", "SL-1");

    expect(started.code).toBe(0);
    expect(started.stderr).toBe("");
    expect(started.stdout).toMatch(/^SL-1: Build a list from recipes\n/);
    expect(started.stdout.endsWith(`\nSL-1 is started: run SL-1-20261201T090000Z.\n\n${BUDGET}`)).toBe(true);
    expect(r.labels("SL-1")).toEqual([LABELS.inProgress]);
  });

  it("ends every step with the budget line, a refused one too", async () => {
    const r = await rig();
    await item(r.main, "start", "SL-1");

    const again = await item(r.main, "start", "SL-1");
    expect(again.code).toBe(0);
    expect(again.stdout.endsWith(`  Pull request: none yet.\n\n${BUDGET}`)).toBe(true);

    const blocked = await item(r.main, "block", "SL-1", "--reason", " No design for the empty list. ");
    expect(blocked).toEqual({
      code: 0,
      stdout: `SL-1 is blocked: No design for the empty list.\nA question is posted on its record. Once someone this project trusts has answered, \`hum item start SL-1\` shows the answer and the run goes on.\n\n${BUDGET}`,
      stderr: "",
    });

    const waiting = await item(r.main, "start", "SL-1");
    expect(waiting.code).toBe(1);
    expect(waiting.stderr).toMatch(/^SL-1 is blocked: No design for the empty list\. It waits on an answer/);
    expect(waiting.stdout.endsWith(`    Not answered yet.\n\n${BUDGET}`)).toBe(true);

    const twice = await item(r.main, "block", "SL-1", "--reason", "Again.");
    expect(twice).toEqual({
      code: 1,
      stdout: BUDGET,
      stderr:
        "SL-1 is already blocked: No design for the empty list. `hum item start SL-1` shows the answer once someone this project trusts has given one.\n",
    });
  });

  it("posts the question it is given, apart from the reason", async () => {
    const r = await rig();
    await item(r.main, "start", "SL-1");

    await item(
      r.main,
      "block",
      "SL-1",
      "--question",
      "A line, or a picture?",
      "--reason",
      "No design for the empty list.",
    );

    const thread = r.github.issue(ISSUES["SL-1"]).thread.map((comment) => comment.body);
    expect(thread).toEqual(['<!-- hum:escalation {"id":"q1"} -->\nA line, or a picture?']);
    expect(r.github.issue(ISSUES["SL-1"]).body).toContain("No design for the empty list.");
  });

  it("says why an item can't start, with no budget line when it has no run", async () => {
    const r = await rig();
    expect(await item(r.main, "start", "SL-2")).toEqual({
      code: 1,
      stdout: "",
      stderr: "SL-2 can't start:\n  waits on SL-1: its pull request isn't merged\n",
    });
    expect(await item(r.main, "block", "SL-2", "--reason", "No design.")).toEqual({
      code: 1,
      stdout: "",
      stderr: "SL-2 has no run under way. Start it with `hum item start SL-2`.\n",
    });
  });

  it("checks a commit and pushes it, with the evidence read from a file", async () => {
    const r = await rig();
    await item(r.main, "start", "SL-1");
    const commit = r.main.commit({ "src/lists/list.ts": "export const add = () => 0;\n" });
    writeFileSync(join(r.cwd, "evidence.md"), written(["AC-1", "AC-2"]));
    r.main.loose.push("evidence.md");
    r.github.report(commit, [{ name: "test" }]);

    const checked = await item(r.main, "check", "SL-1", "--evidence", "evidence.md");

    expect(checked.code).toBe(0);
    expect(checked.stderr).toBe("");
    expect(checked.stdout).toMatch(/^Checks for SL-1 on [0-9a-f]{9}:\n {2}✓ Tests \(npm test\)\n/);
    expect(checked.stdout).toMatch(
      /\nEvery check passed\. `hum item push SL-1` pushes this commit\.\n\nBudget for SL-1: [^\n]+\n$/,
    );

    const pushed = await item(r.main, "push", "SL-1", "--evidence", "evidence.md", "--wait", "0.5");

    expect(pushed.code).toBe(0);
    expect(pushed.stderr).toBe("");
    expect(pushed.stdout).toContain("Opened the draft pull request #5.\nCI passed on");
    expect(pushed.stdout).toMatch(/\n\nBudget for SL-1: [^\n]+\n$/);
    expect(r.github.pull(5).body).toContain("- AC-2: covered by `npm test`.");
  });

  it("reviews an item, records a contested finding, runs the QA pass and hands it to a person", async () => {
    const { r, clone, commit } = await pushed();
    clone.launcher.answer(answer({ findings: [MAJOR] }), answer(), answer());

    const failed = await item(clone, "review", "SL-1");

    expect(failed.code).toBe(1);
    expect(failed.stdout).toMatch(
      new RegExp(`^Review of SL-1, cycle 1, on ${short(commit)}: fails\\n[\\s\\S]+\\n\\nBudget for SL-1: [^\\n]+\\n$`),
    );
    expect(failed.stderr).toContain(`The review didn't pass on ${short(commit)}: 1 major finding is open.`);

    const contested = await item(clone, "contest", "SL-1", "--finding", "F1", "--reason", " Adding comes with SL-2. ");

    expect(contested).toMatchObject({ code: 0, stderr: "" });
    expect(contested.stdout).toMatch(
      /^F1 is contested: Adding comes with SL-2\.\n[^\n]+\n\nBudget for SL-1: [^\n]+\n$/,
    );

    const reviewed = await item(clone, "review", "SL-1");
    const checked = await item(clone, "qa", "SL-1");
    const handed = await item(clone, "ready", "SL-1");

    expect(reviewed).toMatchObject({ code: 0, stderr: "" });
    expect(reviewed.stdout).toContain(`Review of SL-1, cycle 2, on ${short(commit)}: passes`);
    expect(checked).toMatchObject({ code: 0, stderr: "" });
    expect(checked.stdout).toContain(`QA pass of SL-1 on ${short(commit)}: passes`);
    expect(handed).toMatchObject({ code: 0, stderr: "" });
    expect(handed.stdout).toMatch(
      /^SL-1 is ready for a person: pull request #5 is marked ready for review\.\n[\s\S]+\n\nBudget for SL-1: [^\n]+\n$/,
    );
    expect(r.github.pull(5).draft).toBe(false);
    expect(r.labels("SL-1")).toEqual([LABELS.inReview]);
  });

  it("reads the evidence from the standard input when the file is `-`", async () => {
    const r = await rig();
    await item(r.main, "start", "SL-1");
    r.main.commit({ "src/lists/add.ts": "// See AC-2.\nexport {};\n" });
    r.main.stdin = written(["AC-1", "AC-2"], "- `src/lists/add.ts` cites AC-2: the header is generated.");

    const checked = await item(r.main, "check", "SL-1", "--evidence", "-");

    expect(checked.code).toBe(0);
    expect(checked.stdout).toContain("  ✓ The comment check (1 explained in the evidence)\n");
  });

  it("fails with what failed on standard output, a line on standard error and the budget last", async () => {
    const r = await rig();
    await item(r.main, "start", "SL-1");
    r.main.commit({ "src/lists/list.ts": "export const add = () => 0;\n" });
    r.main.commands["npm run lint"] = { passed: false, output: "src/lists/list.ts:1 unused\n" };

    const checked = await item(r.main, "check", "SL-1");

    expect(checked.code).toBe(1);
    expect(checked.stderr).toMatch(/^1 of 4 checks failed on [0-9a-f]{9}\.\n$/);
    expect(checked.stdout).toContain("Lint failed (npm run lint). It ended with:\n  src/lists/list.ts:1 unused\n");
    expect(checked.stdout).toMatch(/\n\nBudget for SL-1: [^\n]+\n$/);

    const pushed = await item(r.main, "push", "SL-1");
    expect(pushed.code).toBe(1);
    expect(pushed.stderr).toContain("The checks haven't passed on");
  });

  it("says so when the evidence can't be read, and does nothing", async () => {
    const r = await rig();
    await item(r.main, "start", "SL-1");
    r.main.commit({ "src/lists/list.ts": "export const add = () => 0;\n" });

    expect(await item(r.main, "check", "SL-1", "--evidence", "missing.md")).toEqual({
      code: 1,
      stdout: "",
      stderr: "missing.md can't be read.\n",
    });
    expect(await item(r.main, "push", "SL-1", "--evidence", "-")).toEqual({
      code: 1,
      stdout: "",
      stderr: "Nothing could be read from the standard input.\n",
    });
    expect(r.main.ran).toEqual([]);
  });

  it.each([
    [[], ITEM_USAGE],
    [["finish", "SL-1"], ITEM_USAGE],
    [["start"], "Usage: hum item start <ID>\n"],
    [["start", "sl-1"], "Usage: hum item start <ID>\n"],
    [["start", "SL-1", "SL-2"], "Usage: hum item start <ID>\n"],
    [["start", "SL-1", "--force", "yes"], "Usage: hum item start <ID>\n"],
    [["check"], "Usage: hum item check <ID> [--evidence <file>]\n"],
    [["check", "SL-1", "evidence.md"], "Usage: hum item check <ID> [--evidence <file>]\n"],
    [["check", "SL-1", "--evidence"], "Usage: hum item check <ID> [--evidence <file>]\n"],
    [["check", "SL-1", "--wait", "2"], "Usage: hum item check <ID> [--evidence <file>]\n"],
    [["push"], "Usage: hum item push <ID> [--evidence <file>] [--wait <minutes>]\n"],
    [["push", "SL-1", "--wait", "soon"], "Usage: hum item push <ID> [--evidence <file>] [--wait <minutes>]\n"],
    [["push", "SL-1", "--wait", "-1"], "Usage: hum item push <ID> [--evidence <file>] [--wait <minutes>]\n"],
    [["push", "SL-1", "--wait", ""], "Usage: hum item push <ID> [--evidence <file>] [--wait <minutes>]\n"],
    [["push", "SL-1", "--force", "yes"], "Usage: hum item push <ID> [--evidence <file>] [--wait <minutes>]\n"],
    [["review"], "Usage: hum item review <ID>\n"],
    [["review", "SL-1", "now"], "Usage: hum item review <ID>\n"],
    [["qa", "sl-1"], "Usage: hum item qa <ID>\n"],
    [["ready"], "Usage: hum item ready <ID>\n"],
    [["contest", "SL-1"], 'Usage: hum item contest <ID> --finding <F1> --reason "<why>"\n'],
    [["contest", "SL-1", "--finding", "F1"], 'Usage: hum item contest <ID> --finding <F1> --reason "<why>"\n'],
    [
      ["contest", "SL-1", "--finding", "F1", "--reason", " "],
      'Usage: hum item contest <ID> --finding <F1> --reason "<why>"\n',
    ],
    [["block", "SL-1"], 'Usage: hum item block <ID> --reason "<why>" [--question "<what to ask>"]\n'],
    [["block", "SL-1", "--reason"], 'Usage: hum item block <ID> --reason "<why>" [--question "<what to ask>"]\n'],
    [["block", "SL-1", "--reason", "  "], 'Usage: hum item block <ID> --reason "<why>" [--question "<what to ask>"]\n'],
    [["block", "--reason", "Why."], 'Usage: hum item block <ID> --reason "<why>" [--question "<what to ask>"]\n'],
    [
      ["block", "SL-1", "--reason", "Why.", "--question", ""],
      'Usage: hum item block <ID> --reason "<why>" [--question "<what to ask>"]\n',
    ],
    [
      ["block", "SL-1", "--reason", "Why.", "--reason", "Or."],
      'Usage: hum item block <ID> --reason "<why>" [--question "<what to ask>"]\n',
    ],
    [
      ["block", "SL-1", "--reason", "Why.", "--because", "x"],
      'Usage: hum item block <ID> --reason "<why>" [--question "<what to ask>"]\n',
    ],
  ])("answers %j with how to call it, and reads nothing", async (args, usage) => {
    const r = await rig();
    const calls = r.github.calls.length;
    expect(await item(r.main, ...args)).toEqual({ code: 2, stdout: "", stderr: usage });
    expect(r.github.calls.length).toBe(calls);
  });

  it("refuses before it reads the control room when the settings aren't the default branch's", async () => {
    const r = await rig();
    rewrite(r.cwd, "hum/config.yaml", (text) => text.replace("hours: 4", "hours: 400"));
    const writes = r.github.writes;

    const refused = await item(r.main, "start", "SL-1");

    expect(refused.code).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refused.stderr).toContain("hum/config.yaml differs from the version on main");
    expect(r.github.writes).toBe(writes);
    expect(r.main.branch()).toBe("main");
  });

  describe("in an agent session", () => {
    const SESSIONS = [
      ["claude-code", { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "s-1" }, "s-1", "claude-opus-5-5"],
      ["codex", { CODEX_THREAD_ID: "0195-t" }, "0195-t", "gpt-5.5"],
      ["opencode", { OPENCODE_SESSION_ID: "ses_1" }, "ses_1", "openrouter/z-ai/glm-5.3-flash"],
    ] as const;

    it.each(SESSIONS)(
      "records the model %s's hooks left for the session, and says nothing about hooks",
      async (tool, variables, session, model) => {
        const r = await rig();
        const clone = r.clone({ variables });
        writeMark(clone.cache, session, { tool, model });

        const started = await item(clone, "start", "SL-1");

        expect(started).toMatchObject({ code: 0, stderr: "" });
        expect((await r.run()).item.steps).toMatchObject([{ step: "build", tool, model }]);
      },
    );

    it.each(SESSIONS)(
      "warns that %s's hooks aren't running when the session left no mark, and records the model as not reported",
      async (tool, variables) => {
        const r = await rig();
        const clone = r.clone({ variables });
        // Another session's mark is no proof for this one.
        writeMark(clone.cache, "someone-else", { tool, model: "a-model" });

        const started = await item(clone, "start", "SL-1");

        expect(started.code).toBe(0);
        expect(started.stderr).toBe(`${hooksWarning(tool)}\n`);
        expect(started.stdout.endsWith(BUDGET)).toBe(true);
        const [step] = (await r.run()).item.steps;
        expect(step).toMatchObject({ step: "build", tool });
        expect(step).not.toHaveProperty("model");
        expect((await item(clone, "block", "SL-1", "--reason", "Why.")).stderr).toBe(`${hooksWarning(tool)}\n`);
      },
    );

    it("tells a Codex CLI session to trust the hooks", () => {
      expect(hooksWarning("codex")).toBe(
        "Hum's hooks aren't running in this session, so the budget isn't shown between commands and the model can't be recorded. Codex CLI only runs a plugin's hooks once you have trusted them: run `/hooks` in an interactive session and trust Hum's. It asks again after an update that changes them. The limits hold without them: every `hum item` command checks them.",
      );
      expect(hooksWarning("claude-code")).toContain("Check that the Hum plugin is enabled (`/plugin`)");
      expect(hooksWarning("opencode")).toContain("listed under `plugins` in your opencode.json");
    });

    it("warns before a refusal too, and holds the limit without the hooks", async () => {
      const r = await rig({ limits: "limits:\n  hours: 1\n" });
      const clone = r.clone({ variables: { CODEX_THREAD_ID: "0195-t" } });
      await item(clone, "start", "SL-1");
      r.pass(61);

      const refused = await item(clone, "start", "SL-1");

      expect(refused.code).toBe(1);
      expect(refused.stderr).toBe(
        `${hooksWarning("codex")}\nSL-1 reached its limit of 1h of run time. It is blocked, and a question is posted on its record for a person. \`hum item start SL-1\` shows the answer once it is there.\n`,
      );
      expect(r.labels("SL-1")).toEqual([LABELS.blocked, LABELS.needsYou]);
    });

    it("warns before it refuses settings that aren't the default branch's", async () => {
      const r = await rig();
      const clone = r.clone({ variables: { CODEX_THREAD_ID: "0195-t" } });
      rewrite(r.cwd, "hum/config.yaml", (text) => text.replace("hours: 4", "hours: 400"));

      const refused = await item(clone, "start", "SL-1");

      expect(refused).toMatchObject({ code: 1, stdout: "" });
      expect(refused.stderr.startsWith(`${hooksWarning("codex")}\n`)).toBe(true);
      expect(refused.stderr).toContain("hum/config.yaml differs from the version on main");
    });

    it("answers a call it can't read with how to call it, and no warning", async () => {
      const r = await rig();
      const clone = r.clone({ variables: { CODEX_THREAD_ID: "0195-t" } });
      expect(await item(clone, "start")).toEqual({ code: 2, stdout: "", stderr: "Usage: hum item start <ID>\n" });
      expect(await item(clone, "finish")).toEqual({ code: 2, stdout: "", stderr: ITEM_USAGE });
    });

    it("says nothing about hooks in a person's own terminal", async () => {
      const r = await rig();
      expect((await item(r.main, "start", "SL-1")).stderr).toBe("");
    });
  });
});

describe("hum budget", () => {
  it("prints the budget line of the item named, and nothing else", async () => {
    const r = await rig();
    await item(r.main, "start", "SL-1");
    r.pass(72);
    const elsewhere = r.clone();

    expect(await budget(elsewhere, "SL-1")).toEqual({
      code: 0,
      stdout: BUDGET.replace("time 0m of 4h (4h left)", "time 1h 12m of 4h (2h 48m left)"),
      stderr: "",
    });
  });

  it("takes the item of the branch the checkout is on", async () => {
    const r = await rig();
    await item(r.main, "start", "SL-1");
    expect(r.main.branch()).toBe("hum/SL-1");
    expect(await budget(r.main)).toEqual({ code: 0, stdout: BUDGET, stderr: "" });
  });

  it("asks which item on any other branch", async () => {
    const r = await rig();
    const calls = r.github.calls.length;
    expect(await budget(r.main)).toEqual({
      code: 2,
      stdout: "",
      stderr: "This checkout isn't on an item's branch. Name the item: hum budget <ID>\n",
    });
    expect(r.github.calls.length).toBe(calls);
  });

  it.each([[["sl-1"]], [["SL-1", "SL-2"]], [["--json"]]])("answers %j with how to call it", async (args) => {
    const r = await rig();
    expect(await budget(r.main, ...args)).toEqual({ code: 2, stdout: "", stderr: "Usage: hum budget [ID]\n" });
  });

  it("says so when the item has no run", async () => {
    const r = await rig();
    expect(await budget(r.main, "SL-1")).toEqual({
      code: 1,
      stdout: "",
      stderr: "SL-1 has no run under way. Start it with `hum item start SL-1`.\n",
    });
  });
});

describe("hum report", () => {
  const filed = async (r: Awaited<ReturnType<typeof rig>>) => {
    const records = (await readTrusted(r.room)).records.filter(isDiscovered);
    return records.map((record) => ({
      ref: record.ref,
      work: record.content.work,
      labels: record.labels.map((label) => label.name),
    }));
  };
  const FILED = (what: string, ref: number) =>
    `Filed ${what} as record ${ref} in example-org/recipe-box. It is a candidate: a person plans it through a pull request on a plan, or dismisses it.\n`;

  it("files a follow-up found while building the item of the current branch", async () => {
    const r = await rig();
    await item(r.main, "start", "SL-1");

    const result = await report(
      r.main,
      "follow-up",
      "--title",
      "Clearing an empty list shows an error",
      "--description",
      "Clearing a list with no ticked items returns a 500.",
    );

    expect(result).toEqual({ code: 0, stdout: FILED("a follow-up", 5), stderr: "" });
    expect(await filed(r)).toEqual([
      {
        ref: "5",
        work: {
          kind: "follow-up",
          title: "Clearing an empty list shows an error",
          description: "Clearing a list with no ticked items returns a 500.",
          foundIn: "SL-1",
          filedBy: "SL-1-20261201T090000Z",
          status: "candidate",
        },
        labels: [LABELS.discovered],
      },
    ]);
    // The item's own run and status are as they were.
    expect(r.labels("SL-1")).toEqual([LABELS.inProgress]);
  });

  const FOLLOW_UP = ["follow-up", "--title", "Clearing an empty list shows an error", "--description", "A 500."];

  it("names the run from the control room, in a clone that has no local copy of it", async () => {
    const r = await rig();
    await item(r.main, "start", "SL-1");
    const fresh = r.clone();
    fresh.checkout("hum/SL-1");

    expect(await report(fresh, ...FOLLOW_UP)).toMatchObject({ code: 0, stderr: "" });

    expect(existsSync(fresh.cache)).toBe(false);
    expect(await filed(r)).toMatchObject([{ work: { foundIn: "SL-1", filedBy: "SL-1-20261201T090000Z" } }]);
  });

  it("names the account when the local copy remembers a run the control room doesn't have", async () => {
    const r = await rig();
    const startedAt = "2026-11-01T09:00:00Z";
    writeCachedItem(r.main.cache, {
      run: "SL-1-20261101T090000Z",
      limits: DEFAULT_LIMITS,
      item: {
        item: "SL-1",
        startedAt,
        localFixRounds: 0,
        ciFixRounds: 0,
        reviewCycles: 0,
        reviews: [],
        qaPasses: [],
        steps: [{ step: "build", role: "strong-reasoning", startedAt }],
        blocks: [],
      },
    });
    r.main.checkout("hum/SL-1");

    expect(await report(r.main, ...FOLLOW_UP)).toMatchObject({ code: 0, stderr: "" });

    expect(await filed(r)).toMatchObject([{ work: { foundIn: "SL-1", filedBy: "olive" } }]);
  });

  it("files a problem with Hum from anywhere, in the name of the account when no run filed it", async () => {
    const r = await rig();

    const result = await report(
      r.main,
      "problem",
      "--title",
      "hum next lists SL-3 twice",
      "--description",
      "Seen after a sync.",
    );

    expect(result).toEqual({ code: 0, stdout: FILED("a problem with Hum", 5), stderr: "" });
    expect(await filed(r)).toEqual([
      {
        ref: "5",
        work: {
          kind: "problem",
          title: "hum next lists SL-3 twice",
          description: "Seen after a sync.",
          filedBy: "olive",
          status: "candidate",
        },
        labels: [LABELS.discovered, LABELS.problem],
      },
    ]);
  });

  it("files a defect in an accepted item, naming it and the item whose work found it", async () => {
    const r = await rig();

    const result = await report(
      r.main,
      "defect",
      "--item",
      "SL-1",
      "--found-in",
      "SL-2",
      "--title",
      "Cups and millilitres are added together",
      "--description",
      "A list built from two recipes shows 3 for 1 cup and 2 ml.",
    );

    expect(result).toEqual({ code: 0, stdout: FILED("a defect", 5), stderr: "" });
    expect(await filed(r)).toMatchObject([
      {
        work: { kind: "defect", defectIn: "SL-1", foundIn: "SL-2", filedBy: "olive" },
        labels: [LABELS.discovered, LABELS.defect],
      },
    ]);
  });

  it.each([
    [[]],
    [["follow-up"]],
    [["follow-up", "--title", "A title"]],
    [["follow-up", "--description", "What."]],
    [["follow-up", "--title", " ", "--description", "What."]],
    [["bug", "--title", "A title", "--description", "What."]],
    [["follow-up", "extra", "--title", "A title", "--description", "What."]],
    [["follow-up", "--title", "A title", "--description", "What.", "--found-in", "the list"]],
    [["follow-up", "--title", "A title", "--description", "What.", "--item", "SL-1"]],
    [["problem", "--title", "A title", "--description", "What.", "--item", "SL-1"]],
    [["defect", "--title", "A title", "--description", "What."]],
    [["defect", "--title", "A title", "--description", "What.", "--item", "the list"]],
    [["follow-up", "--title", "A title", "--description", "What.", "--severity", "high"]],
  ])("answers %j with how to call it, and files nothing", async (args) => {
    const r = await rig();
    const calls = r.github.calls.length;
    const result = await report(r.main, ...args);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/^Usage: hum report <kind> --title "<title>" --description "<what and where>"/);
    expect(result.stderr).toContain("  defect     A defect in an item that was accepted. Name that item with --item\n");
    expect(r.github.calls.length).toBe(calls);
  });
});
