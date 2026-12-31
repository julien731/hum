import { describe, expect, it } from "vitest";
import { makeMetricsCommand } from "../../src/cli/metrics.js";
import { makeReportCommand } from "../../src/cli/report.js";
import type { Metrics } from "../../src/metrics/read.js";
import { bufferIo } from "../helpers.js";
import { answer, MINOR, PULL, pushed } from "../runs/reviewing.js";
import { type Clone, rig } from "../runs/rig.js";
import { rewrite } from "./checkout.js";

async function metrics(clone: Clone, ...args: string[]) {
  const io = bufferIo();
  const code = await makeMetricsCommand(clone.env).run(args, io);
  return { code, stdout: io.stdout, stderr: io.stderr };
}

/** SL-1 of the fixture project built, reviewed once, handed over and merged, with what came after. */
async function delivered() {
  const made = await pushed();
  const { r, clone } = made;
  r.pass(40);
  clone.launcher.answer(
    { outcome: "completed", text: answer({ findings: [MINOR] }), durationMs: 360_000, costUsd: 0.42 },
    answer(),
  );
  await clone.review("SL-1");
  await clone.qa("SL-1");
  r.pass(10);
  const ready = await clone.ready("SL-1");
  if (!ready.ok) throw new Error(ready.err);
  r.github.reviewPullRequest("colin", PULL, "CHANGES_REQUESTED");
  r.github.reviewPullRequest("mallory", PULL, "CHANGES_REQUESTED");
  r.github.push("hum/SL-1", "5e4d3c2b1a0f9e8d7c6b5a4f3e2d1c0b9c8b7a6f");
  r.github.mergePullRequest(PULL, "colin");
  r.pass(600);
  return made;
}

describe("hum metrics", () => {
  it("prints what each item took, then each pairing, and writes nothing", async () => {
    const { r, clone } = await delivered();
    const writes = r.github.writes;

    const result = await metrics(clone);

    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(
      result.stdout.startsWith(`Measurements of shopping-list: 3 items, 1 with a run on record.

Time and cost
  Item  Building  Machine review  Person's review  Blocked  Cost
  SL-1  43m       7m              4m               0s       $0.42 for 1 of 3 steps
  SL-2  –         –               –                –        –
  SL-3  –         –               –                –        –

Fix rounds and review cycles
  Item  Local fix rounds  CI fix rounds  Review cycles
  SL-1  0                 0              1
  SL-2  –                 –              –
  SL-3  –                 –              –

Findings and comments, per 1,000 changed lines
  Item  Changed lines  Major findings  Minor findings  Comment lines
  SL-1  1              0.0             1000.0          0.0
  SL-2  –              –               –               –
  SL-3  –              –               –               –

After the hand-over
  Item  Reverted  Commits after ready  Changes requested  Defects
  SL-1  no        1                    1                  0
  SL-2  –         –                    –                  –
  SL-3  –         –                    –                  –

Who built and reviewed
  SL-1  built by claude-code (opus), reviewed by codex (gpt-5.5): passes
  SL-2  no run on record
  SL-3  no run on record

Blocked, and why
  nothing

By the tool and model that built
  Time and cost
    Pairing             Items  Building  Machine review  Person's review  Blocked  Cost
    claude-code (opus)  1      43m*      7m*             4m*              0s*      $0.42 for 1 of 3 steps*
`),
    ).toBe(true);
    expect(result.stdout).toContain("By the tool and model that reviewed\n");
    expect(result.stdout).toContain(
      "    codex (gpt-5.5)  1      0 of 1*   1*                   1*                 0*\n",
    );
    expect(result.stdout.endsWith("* rests on fewer than three items.\n")).toBe(true);
    expect(r.github.writes).toBe(writes);
  });

  it("prints the same as JSON with --json, with a revert and a defect report that came after the merge", async () => {
    const { r, clone } = await delivered();
    r.github.commitToMain(`Revert "SL-1"\n\nThis reverts commit ${r.github.pull(PULL).mergeCommit}.`);
    const io = bufferIo();
    const filed = await makeReportCommand(clone.env).run(
      [
        "defect",
        "--item",
        "SL-1",
        "--title",
        "The list loses an item",
        "--description",
        "Adding salt twice drops the pepper.",
      ],
      io,
    );
    expect({ filed, err: io.stderr }).toEqual({ filed: 0, err: "" });
    const writes = r.github.writes;

    const result = await metrics(clone, "--json", "shopping-list");

    expect(result).toMatchObject({ code: 0, stderr: "" });
    const printed = JSON.parse(result.stdout) as Metrics;
    expect(printed.features).toEqual(["shopping-list"]);
    expect(printed.items.map((item) => item.item)).toEqual(["SL-1", "SL-2", "SL-3"]);
    expect(printed.items[0]).toMatchObject({
      feature: "shopping-list",
      pullRequest: { number: PULL, state: "merged" },
      builtBy: [{ tool: "claude-code", model: "opus" }],
      reviewedBy: [{ tool: "codex", model: "gpt-5.5" }],
      buildingMs: 43 * 60_000,
      machineReviewMs: 7 * 60_000,
      personReviewMs: 4 * 60_000,
      blockedMs: 0,
      localFixRounds: 0,
      ciFixRounds: 0,
      reviewCycles: 1,
      reviewResults: ["passes"],
      changedLines: 1,
      commentLines: 0,
      findings: { major: 0, minor: 1 },
      cost: { usd: 0.42, steps: 3, reported: 1 },
      reverted: true,
      commitsAfterReady: 1,
      changesRequested: 1,
      defects: 1,
    });
    expect(printed.builders).toMatchObject([
      { pairing: "claude-code (opus)", items: ["SL-1"], figures: { reverted: { value: 1, items: 1 } } },
    ]);
    expect(printed.reviewers).toMatchObject([{ pairing: "codex (gpt-5.5)", items: ["SL-1"] }]);
    expect(printed.ignored).toEqual({ records: 0, labels: 0, comments: 0, pullRequests: 0 });
    expect(r.github.writes).toBe(writes);
  });

  it("measures an item that is still being built, with nothing after the hand-over", async () => {
    const { r, clone } = await pushed();
    r.pass(25);

    const result = await metrics(clone);

    expect(result.stdout).toContain("  SL-1  25m       –               –                0s       not measured\n");
    expect(result.stdout).toContain("  SL-1  built by claude-code (opus), not reviewed yet\n");
    expect(result.stdout).toContain("  SL-1  –         –                    –                  –\n");
  });

  it("refuses a feature the control room doesn't hold", async () => {
    const r = await rig();

    expect(await metrics(r.main, "pantry")).toEqual({
      code: 1,
      stdout: "",
      stderr: "The control room holds no feature named pantry. It holds: shopping-list.\n",
    });
  });

  it("says that nothing was synced yet, and prints an empty list with --json", async () => {
    const r = await rig({ synced: false });

    expect(await metrics(r.main)).toEqual({
      code: 0,
      stdout: "The control room holds no feature yet. `hum sync` creates one for each approved plan.\n",
      stderr: "",
    });
    expect(JSON.parse((await metrics(r.main, "--json")).stdout)).toMatchObject({ features: [], items: [] });
    expect(r.github.writes).toBe(0);
  });

  it("answers an option it doesn't know with how to call it, and reads nothing", async () => {
    const r = await rig();
    const calls = r.github.calls.length;

    expect(await metrics(r.main, "--csv")).toEqual({
      code: 2,
      stdout: "",
      stderr: "Usage: hum metrics [<feature>...] [--json]\n",
    });
    expect(r.github.calls.length).toBe(calls);
  });

  it("refuses before it reads the control room when the settings aren't the default branch's", async () => {
    const r = await rig();
    rewrite(r.cwd, "hum/config.yaml", (text) => text.replace("hours: 4", "hours: 400"));

    const refused = await metrics(r.main);

    expect(refused.code).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refused.stderr).toContain("hum/config.yaml differs from the version on main");
  });
});
