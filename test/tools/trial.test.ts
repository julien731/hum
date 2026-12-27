// What `npm run test:tools` does before it reaches GitHub: finding the sandbox it was asked for, and
// giving each build a copy of the trial project that shares nothing with any other run.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseConfig } from "../../src/formats/config.js";
import { parsePlan } from "../../src/formats/plan.js";
import { validatePath } from "../../src/formats/project.js";
import { SpecFrontmatterSchema } from "../../src/formats/spec.js";
import { FEATURE_NAME } from "../../src/model/documents.js";
import { repoRoot } from "../helpers.js";
import {
  namespaced,
  openSandbox,
  planTrials,
  readModels,
  readSandbox,
  reviewIn,
  trialFiles,
  trialRoles,
  wrongInHandOver,
  wrongInRuns,
} from "./trial.mjs";

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folder(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "hum-trial-"));
  temps.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

describe("a trial's namespace", () => {
  const original = trialFiles(repoRoot);
  const namespace = { key: "T4FA9C10", feature: "pantry-4fa9c1-0", repository: "sandbox-owner/sandbox" };
  const files = namespaced(original, namespace);

  it("is a valid Hum project with one item of its own", () => {
    const root = folder(files);
    const planFile = "hum/specs/pantry-4fa9c1-0/plan.md";

    expect(validatePath("hum", root).diagnostics).toEqual([]);
    expect(parsePlan(files[planFile] ?? "", planFile, namespace.feature).value?.items).toMatchObject([
      { id: "T4FA9C10-1", type: "build", dependsOn: [] },
    ]);
    expect(files["hum/specs/pantry-4fa9c1-0/spec.md"]).toContain("key: T4FA9C10\n");
  });

  it("names the sandbox as its control room and keeps the project's checks", () => {
    const config = parseConfig(files["hum/config.yaml"] ?? "", "hum/config.yaml").value;

    expect(config?.controlRoom?.repository).toBe("sandbox-owner/sandbox");
    expect(config?.checks.commands).toEqual([{ name: "Tests", run: "npm test" }]);
  });

  it("leaves nothing of the original's key, feature or repository under hum/", () => {
    const hum = Object.entries(files).filter(([path]) => path.startsWith("hum/"));

    expect(hum.map(([path]) => path).sort()).toEqual([
      "hum/config.yaml",
      "hum/specs/pantry-4fa9c1-0/plan.md",
      "hum/specs/pantry-4fa9c1-0/spec.md",
    ]);
    for (const [, text] of hum) {
      expect(text).not.toMatch(/\bPT\b/);
      expect(text).not.toContain("pantry-totals");
      expect(text).not.toContain("example-org");
    }
  });

  it("gets the roles it is given, with a model to review another family's work or without", () => {
    const models = { claude: "sonnet", codex: "gpt-5.5", opencode: "openai/gpt-5.5" };
    const roles = (otherFamily: boolean) =>
      parseConfig(
        namespaced(original, { ...namespace, roles: trialRoles(models, otherFamily) })["hum/config.yaml"] ?? "",
        "hum/config.yaml",
      ).value?.roles;
    const each = { "claude-code": "sonnet", codex: "gpt-5.5", opencode: "openai/gpt-5.5" };

    expect(roles(true)).toEqual({ "strong-reasoning": each, "different-family": each });
    expect(roles(false)).toEqual({ "strong-reasoning": each });
    expect(parseConfig(files["hum/config.yaml"] ?? "", "hum/config.yaml").value?.roles).toEqual({});
  });

  it("doesn't touch the code", () => {
    const code = (all: Record<string, string>) =>
      Object.fromEntries(Object.entries(all).filter(([path]) => !path.startsWith("hum/")));

    expect(code(files)).toEqual(code(original));
    expect(Object.keys(code(files)).sort()).toEqual(["README.md", "package.json", "src/units.js", "test/units.js"]);
  });
});

describe("the trials of a run", () => {
  it("gives each tool a project, and one more that changes hands from the first tool to the last", () => {
    const { run, builds, handover } = planTrials(["claude", "codex", "opencode"]);

    expect(run).toMatch(/^\d{14}-[0-9a-f]{6}$/);
    expect(builds.map((trial) => [trial.tool, trial.name])).toEqual([
      ["claude", "claude"],
      ["codex", "codex"],
      ["opencode", "opencode"],
    ]);
    expect(handover).toMatchObject({ name: "handover", from: "claude", to: "opencode" });
  });

  it("gives every project a key, a feature name and a branch nobody else has", () => {
    const { builds, handover } = planTrials(["claude", "codex", "opencode"]);
    const trials = [...builds, ...(handover ? [handover] : [])];

    for (const trial of trials) {
      expect(SpecFrontmatterSchema.shape.key.safeParse(trial.key).success).toBe(true);
      expect(trial.feature).toMatch(FEATURE_NAME);
      expect(trial.item).toBe(`${trial.key}-1`);
      expect(trial.branch).toBe(`hum/${trial.item}`);
    }
    for (const field of ["name", "key", "feature", "branch"] as const) {
      expect(new Set(trials.map((trial) => trial[field])).size).toBe(4);
    }
    expect(planTrials(["claude"]).builds[0]?.key).not.toBe(builds[0]?.key);
  });

  it("expects an independent review of a build whose reviewing tool is on the machine, and none for the handover", () => {
    const all = planTrials(["claude", "codex", "opencode"]);
    const alone = planTrials(["claude", "opencode"], ["claude", "opencode"]);
    const one = planTrials(["claude"], ["claude", "codex"]);

    expect(all.builds.map((trial) => [trial.tool, trial.otherFamily, trial.independent])).toEqual([
      ["claude", true, true],
      ["codex", true, true],
      ["opencode", true, true],
    ]);
    expect(all.handover).toMatchObject({ otherFamily: false, independent: false });
    // Claude Code's work goes to Codex CLI, which this machine doesn't have. OpenCode reviews its own.
    expect(alone.builds.map((trial) => trial.independent)).toEqual([false, true]);
    expect(one.builds.map((trial) => trial.independent)).toEqual([true]);
  });

  it("has no handover with one tool", () => {
    expect(planTrials(["codex"])).toMatchObject({ builds: [{ tool: "codex" }], handover: undefined });
  });
});

describe("what CI says of a build's last commit", () => {
  const run = (name: string, status: string, conclusion: string | null = null) => ({ name, status, conclusion });

  it("is nothing wrong when every run ended and passed, was skipped or stayed neutral, or when there is none", () => {
    expect(wrongInRuns([])).toBeUndefined();
    expect(
      wrongInRuns([
        run("test", "completed", "success"),
        run("deploy", "completed", "skipped"),
        run("lint", "completed", "neutral"),
      ]),
    ).toBeUndefined();
  });

  it("is unfinished while a run is queued or going, whatever the others answered", () => {
    expect(wrongInRuns([run("test", "in_progress"), run("lint", "completed", "success"), run("build", "queued")])).toBe(
      "CI hasn't finished on the last commit: test, build",
    );
    expect(wrongInRuns([run("test", "queued"), run("lint", "completed", "failure")])).toBe(
      "CI hasn't finished on the last commit: test",
    );
  });

  it("fails for a run that ended any other way than passing", () => {
    expect(
      wrongInRuns([
        run("test", "completed", "failure"),
        run("lint", "completed", "success"),
        run("build", "completed", "cancelled"),
        run("scan", "completed", "action_required"),
      ]),
    ).toBe("CI fails on the last commit: test, build, scan");
  });
});

describe("what a build leaves for a person", () => {
  const sha = "9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d";
  const trial = { item: "T4FA9C10-1", independent: true };
  const review = { item: trial.item, cycle: 1, commit: sha, result: "passes", independent: true };
  const comment = (posted: object) => ({
    body: `<!-- hum:review ${JSON.stringify(posted)} -->\n## Review of ${trial.item}`,
  });
  const body = (lines: string[] = []) =>
    [
      `<!-- hum:evidence item=${trial.item} -->`,
      "## Proof",
      "",
      `**Commit:** ${sha}`,
      "",
      "- Tests: passed",
      "- The guard on tests: passed",
      "- The comment check: passed",
      "",
      "## Review",
      "",
      `**Commit:** ${sha}`,
      "",
      "The final review passed in cycle 1, as a light review of 12 changed lines. The QA pass passed.",
      ...lines,
      "",
      "## AI disclosure",
      "",
      "Built by Claude Code with sonnet (strong-reasoning role). Reviewed by Codex CLI with gpt-5.5 (different-family role).",
      "",
    ].join("\n");
  const pull = (text = body(), draft = false) => ({ body: text, draft, head: { sha } });
  const wrong = (
    over: { pull?: ReturnType<typeof pull>; comments?: Array<{ body: string }>; expected?: boolean } = {},
  ) =>
    wrongInHandOver(
      { ...trial, independent: over.expected ?? true },
      over.pull ?? pull(),
      over.comments ?? [comment(review)],
      ["claude"],
    );

  it("is nothing wrong for a pull request marked ready, with its evidence and a passing review of the last commit", () => {
    expect(wrong()).toBeUndefined();
  });

  it.each([
    ["the pull request is still a draft: `hum item ready` didn't hand it over", { pull: pull(body(), true) }],
    ["the description isn't the item's evidence", { pull: pull(body().replace("hum:evidence", "hum:note")) }],
    ["the evidence isn't for the last commit pushed", { pull: pull(body().replaceAll(sha, "0".repeat(40))) }],
    [
      'the evidence doesn\'t show "The guard on tests" as passed',
      { pull: pull(body().replace("- The guard on tests: passed\n", "")) },
    ],
    ["the evidence doesn't say Claude Code built it", { pull: pull(body().replace("Claude Code", "A person")) }],
    [
      "the evidence has no Review section for the last commit",
      { pull: pull(body().replace("## Review\n", "## Notes\n")) },
    ],
    [
      "the evidence doesn't say the QA pass passed",
      { pull: pull(body().replace("The QA pass passed.", "The project runs no QA pass.")) },
    ],
    [
      "the evidence says the review was not independent",
      { pull: pull(body(["", "This review was not independent: it ran in a fresh context."])) },
    ],
    ["the evidence doesn't say the review was not independent", { expected: false }],
    ["the pull request has no review comment", { comments: [{ body: "Looks good to me." }] }],
    ["the last review isn't of the last commit pushed", { comments: [comment({ ...review, commit: "0".repeat(40) })] }],
    ["the last review didn't pass", { comments: [comment(review), comment({ ...review, cycle: 2, result: "fails" })] }],
    [
      "the review was independent, and the other way round was expected",
      {
        expected: false,
        pull: pull(body(["", "This review was not independent: it ran in a fresh context."])),
      },
    ],
  ])("is that %s", (what, over) => {
    expect(wrong(over)).toBe(what);
  });

  it("reads the last review of the item, and skips what isn't one", () => {
    const other = comment({ ...review, item: "T4FA9C11-1", cycle: 7 });
    const broken = { body: "<!-- hum:review {not json} -->" };

    expect(
      reviewIn([comment(review), comment({ ...review, cycle: 2 }), other, broken, { body: null }], trial.item),
    ).toMatchObject({
      cycle: 2,
    });
    expect(reviewIn([other, broken, {}], trial.item)).toBeUndefined();
  });
});

describe("the models a run reviews with", () => {
  it("are the trial's own, unless .env names another for a tool", () => {
    const own = readModels(folder({}));
    const asked = readModels(folder({ ".env": "HUM_TEST_CODEX_MODEL=gpt-5.5\nHUM_TEST_CLAUDE_MODEL=\n" }));

    expect(Object.keys(own)).toEqual(["claude", "codex", "opencode"]);
    expect(asked).toEqual({ ...own, codex: "gpt-5.5" });
  });
});

describe("what a build session is given", () => {
  const open = () =>
    openSandbox({
      root: repoRoot,
      repository: "sandbox-owner/sandbox",
      token: "made-up-token",
      models: readModels(repoRoot),
      run: "20261201094100-4fa9c1",
      script: "hum.js",
      temp: () => "",
    });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is the sandbox's token, and no other GitHub credential of the shell that started the run", () => {
    vi.stubEnv("GH_TOKEN", "a-person's-own-token");
    vi.stubEnv("GITHUB_TOKEN", "another-token");
    vi.stubEnv("GITHUB_ENTERPRISE_TOKEN", "a-third-token");
    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", "credential.helper");
    vi.stubEnv("GIT_CONFIG_VALUE_0", "store");

    const { env } = open();

    expect(env.GITHUB_TOKEN).toBe("made-up-token");
    expect(Object.keys(env).filter((name) => /^(GH|GITHUB)_/.test(name))).toEqual(["GITHUB_TOKEN"]);
    expect(env.GIT_CONFIG_COUNT).toBe("1");
    expect(env.GIT_CONFIG_KEY_0).toBe("http.https://github.com/.extraheader");
    expect(env.PATH).toBe(process.env.PATH);
  });

  it("is cut out of anything the run prints", () => {
    const { env, scrub } = open();

    expect(scrub(`remote: made-up-token ${env.GIT_CONFIG_VALUE_0}`)).toBe(
      "remote: [token] AUTHORIZATION: basic [token]",
    );
  });
});

describe("the sandbox a run is asked to use", () => {
  const config = "control_room:\n  adapter: github\n  repository: example-org/real-work\n";
  const asked = "HUM_TEST_GITHUB_REPO=sandbox-owner/sandbox\nHUM_TEST_GITHUB_TOKEN=made-up-token\n";

  it("is the one .env names", () => {
    const root = folder({ "hum/config.yaml": config, ".env": asked });

    expect(readSandbox(root)).toEqual({ repository: "sandbox-owner/sandbox", token: "made-up-token" });
  });

  it("is none without a .env, or without a token in it", () => {
    expect(readSandbox(folder({ "hum/config.yaml": config }))).toBeUndefined();
    expect(
      readSandbox(folder({ "hum/config.yaml": config, ".env": "HUM_TEST_GITHUB_REPO=sandbox-owner/sandbox\n" })),
    ).toBeUndefined();
  });

  it("is never the project's own control room", () => {
    const root = folder({
      "hum/config.yaml": config,
      ".env": asked.replace("sandbox-owner/sandbox", "Example-Org/Real-Work"),
    });

    expect(() => readSandbox(root)).toThrow("this project's own control room");
  });
});
