// What `npm run test:pairings` does, with the agent tools, the sandbox and `hum metrics` replaced by
// fakes: no test calls a model or reaches GitHub.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseConfig } from "../../src/formats/config.js";
import { structureFor } from "../../src/runs/brief.js";
import { repoRoot } from "../helpers.js";
import { namespaced, trialFiles, trialRoles } from "../tools/trial.mjs";
import {
  DEFAULT_PAIRINGS,
  type Machine,
  notSetUp,
  type Pairing,
  type PairingTrial,
  pairingName,
  parsePairings,
  planPairings,
  readPairings,
  runTrial,
  sideBySide,
  structureSettings,
} from "./trial.mjs";

const CLAUDE: Pairing = { tool: "claude", model: "opus" };
const GLM: Pairing = { tool: "opencode", model: "openrouter/z-ai/glm-5.3-flash" };
const SANDBOX = { repository: "sandbox-owner/sandbox", token: "made-up-token" };
const GLM_NAME = "opencode (openrouter/z-ai/glm-5.3-flash)";

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A machine with every tool, where OpenCode offers GLM. */
const machine = (given: Partial<Machine> = {}): Machine => ({
  tools: ["claude", "codex", "opencode"],
  installed: () => true,
  models: (tool) => (tool === "opencode" ? ["opencode/deepseek-v4.1-flash-free", GLM.model] : undefined),
  ...given,
});

interface Faked {
  machine?: Machine;
  sandbox?: typeof SANDBOX | undefined;
  pairings?: Pairing[];
  keep?: boolean;
  /** What is wrong with a build's hand-over. Nothing by default. */
  wrong?(trial: PairingTrial): string | undefined;
  /** How a build's session ends. */
  session?(trial: PairingTrial): { code: number | null; output: string; costUsd?: number };
  publish?(): Promise<void>;
  left?: string[];
}

/** The trial with everything it reaches replaced, and a record of what it did, in order. */
async function trial(faked: Faked = {}) {
  const lines: string[] = [];
  const did: string[] = [];
  const published: PairingTrial[] = [];
  const failed = await runTrial({
    pairings: faked.pairings ?? [CLAUDE, GLM],
    machine: faked.machine ?? machine(),
    sandbox: "sandbox" in faked ? faked.sandbox : SANDBOX,
    keep: faked.keep ?? false,
    print: (line) => lines.push(line),
    open(run) {
      did.push(`open ${run}`);
      return {
        scrub: (text) => text.replaceAll(SANDBOX.token, "[token]"),
        async publish(trials) {
          did.push("publish");
          published.push(...(trials as PairingTrial[]));
          await faked.publish?.();
        },
        async wrongWith(one, builders) {
          did.push(`check ${one.name} built by ${builders.join("+")}`);
          return faked.wrong?.(one as PairingTrial);
        },
        async cleanup(trials) {
          did.push(`cleanup ${trials.length}`);
          return faked.left ?? [];
        },
      };
    },
    async build(_box, one) {
      did.push(`build ${one.name} on ${one.model}`);
      return faked.session?.(one) ?? { code: 0, output: "done", costUsd: one.structured ? 1.5 : 1.25 };
    },
    async measure(_box, trials) {
      did.push(`measure ${trials.map((one) => one.feature).length}`);
      return {
        text: `Measurements of ${trials.length} features.\n`,
        items: trials.map((one) => ({
          item: one.item,
          reviewResults: one.structured ? ["passes"] : ["fails", "passes"],
        })),
      };
    },
  });
  return { failed, lines, did, published, text: lines.join("\n") };
}

describe("the pairings to measure", () => {
  it("are Claude in Claude Code and GLM in OpenCode through OpenRouter when nothing lists any", () => {
    const root = mkdtempSync(join(tmpdir(), "hum-pairings-"));
    temps.push(root);

    expect(parsePairings(DEFAULT_PAIRINGS)).toEqual([CLAUDE, GLM]);
    expect(readPairings(root)).toEqual([CLAUDE, GLM]);
    writeFileSync(join(root, ".env"), "HUM_TEST_PAIRINGS=\n");
    expect(readPairings(root)).toEqual([CLAUDE, GLM]);
  });

  it("are the ones .env lists, each a tool and a model as that tool names it", () => {
    const root = mkdtempSync(join(tmpdir(), "hum-pairings-"));
    temps.push(root);
    writeFileSync(join(root, ".env"), "HUM_TEST_PAIRINGS=codex=gpt-5.5, opencode = ollama/qwen3-coder:30b ,\n");

    expect(readPairings(root)).toEqual([
      { tool: "codex", model: "gpt-5.5" },
      { tool: "opencode", model: "ollama/qwen3-coder:30b" },
    ]);
  });

  it.each([
    ["claude=opus", 'holds "claude=opus", which isn\'t a pairing'],
    ["opus", 'holds "opus", which isn\'t a pairing'],
    ["claude-code=", 'holds "claude-code=", which isn\'t a pairing'],
    ["claude-code=opus 4", 'holds "claude-code=opus 4", which isn\'t a pairing'],
    ["claude-code=opus,claude-code=opus", "lists claude-code (opus) twice"],
    [" , ", "lists no pairing"],
  ])("refuse the list %j", (list, why) => {
    expect(() => parsePairings(list)).toThrow(why);
  });

  it("are named the way `hum metrics` names them", () => {
    expect(pairingName(CLAUDE)).toBe("claude-code (opus)");
    expect(pairingName(GLM)).toBe(GLM_NAME);
  });
});

describe("a pairing that isn't set up", () => {
  it("is one whose tool isn't installed", () => {
    const without = machine({ installed: (command) => command !== "opencode" });

    expect(notSetUp(GLM, without)).toBe("OpenCode isn't installed");
    expect(notSetUp(CLAUDE, without)).toBeUndefined();
  });

  it("is one whose model its tool doesn't offer on this machine", () => {
    const noKey = machine({ models: () => ["opencode/deepseek-v4.1-flash-free"] });

    expect(notSetUp(GLM, noKey)).toBe(
      "OpenCode doesn't offer openrouter/z-ai/glm-5.3-flash on this machine: set up openrouter in it first",
    );
    expect(notSetUp({ tool: "opencode", model: "glm" }, noKey)).toBe(
      "OpenCode doesn't offer glm on this machine: set up its provider in it first",
    );
  });

  it("isn't one whose tool can't list its models", () => {
    expect(notSetUp(CLAUDE, machine())).toBeUndefined();
    expect(notSetUp(GLM, machine())).toBeUndefined();
  });
});

describe("the builds of a trial", () => {
  const { run, trials } = planPairings([CLAUDE, GLM], ["claude", "opencode"]);

  it("are two for each pairing, the one without the extra structure first", () => {
    expect(trials.map(({ tool, model, structured }) => ({ tool, model, structured }))).toEqual([
      { ...CLAUDE, structured: false },
      { ...CLAUDE, structured: true },
      { ...GLM, structured: false },
      { ...GLM, structured: true },
    ]);
    expect(run).toMatch(/^\d{14}-[0-9a-f]{6}$/);
  });

  it("each have a project, an item and a branch nobody else has", () => {
    for (const field of ["name", "key", "item", "feature", "branch"] as const) {
      expect(new Set(trials.map((one) => one[field])).size).toBe(4);
    }
    expect(trials[0]).toMatchObject({ name: "0-claude-plain", otherFamily: true });
    expect(trials[3]).toMatchObject({ name: "3-opencode-structured" });
    expect(trials[3]?.item).toBe(`${trials[3]?.key}-1`);
    expect(trials[3]?.branch).toBe(`hum/${trials[3]?.item}`);
  });

  it("expect an independent review only where the tool that reviews is installed", () => {
    // Codex CLI reviews what Claude Code built, and OpenCode reviews its own work on another model.
    expect(trials.map((one) => one.independent)).toEqual([false, false, true, true]);
    const withCodex = planPairings([CLAUDE], ["claude", "codex"]);
    expect(withCodex.trials.map((one) => one.independent)).toEqual([true, true]);
  });

  it("differ only by the extra structure in their settings, which Hum reads as a rule for the builder's tool", () => {
    const models = { claude: "sonnet", codex: "gpt-5.5", opencode: "opencode/deepseek-v4.1-flash-free" };
    const settingsOf = (one: PairingTrial) => {
      const files = namespaced(trialFiles(repoRoot), {
        key: one.key,
        feature: one.feature,
        repository: SANDBOX.repository,
        roles: `${trialRoles(models, one.otherFamily)}${one.settings ?? ""}`,
      });
      const parsed = parseConfig(files["hum/config.yaml"] ?? "", "hum/config.yaml");
      expect(parsed.diagnostics).toEqual([]);
      if (parsed.value === undefined) throw new Error("The settings don't parse.");
      return parsed.value;
    };
    const [plain, structured, , glm] = trials.map(settingsOf);

    expect(plain?.structure).toEqual([]);
    expect(structured?.roles).toEqual(plain?.roles);
    expect(
      structureFor(structured?.structure ?? [], "strong-reasoning", { tool: "claude-code", model: "opus" }),
    ).toEqual(["plan-template", "step-list", "reasoning"]);
    expect(
      structureFor(structured?.structure ?? [], "strong-reasoning", { tool: "opencode", model: GLM.model }),
    ).toEqual([]);
    expect(
      structureFor(glm?.structure ?? [], "strong-reasoning", { tool: "opencode", model: "whatever its hooks say" }),
    ).toEqual(["plan-template", "step-list", "reasoning"]);
    expect(structureSettings("codex")).toContain("    tool: codex\n");
  });
});

describe("the pairing trial", () => {
  it("has each pairing build the item without and with the extra structure, then measures them all at once", async () => {
    const { failed, did, published } = await trial();

    expect(failed).toBe(0);
    expect(did).toEqual([
      expect.stringMatching(/^open \d{14}-[0-9a-f]{6}$/),
      "publish",
      "build 0-claude-plain on opus",
      "check 0-claude-plain built by claude",
      "build 1-claude-structured on opus",
      "check 1-claude-structured built by claude",
      "build 2-opencode-plain on openrouter/z-ai/glm-5.3-flash",
      "check 2-opencode-plain built by opencode",
      "build 3-opencode-structured on openrouter/z-ai/glm-5.3-flash",
      "check 3-opencode-structured built by opencode",
      "measure 4",
      "cleanup 4",
    ]);
    expect(published.map((one) => one.settings?.includes("structure:") ?? false)).toEqual([false, true, false, true]);
  });

  it("prints the builds side by side with their strict review results, then what `hum metrics` says of them", async () => {
    const { lines, published, text } = await trial();
    const [a, b, c, d] = published.map((one) => one.item);

    expect(lines.filter((line) => line.startsWith("✓"))).toEqual([
      "✓ claude-code (opus), without the extra structure: the build skill took the item from ready to a pull request a person can review",
      "✓ claude-code (opus), with the extra structure: the build skill took the item from ready to a pull request a person can review",
      `✓ ${GLM_NAME}, without the extra structure: the build skill took the item from ready to a pull request a person can review`,
      `✓ ${GLM_NAME}, with the extra structure: the build skill took the item from ready to a pull request a person can review`,
    ]);
    expect(text).toContain(`
| Item | Built by | Extra structure | Outcome | Strict review results | Build session cost |
| --- | --- | --- | --- | --- | --- |
| ${a} | claude-code (opus) | without | handed over | fails, passes | $1.25 |
| ${b} | claude-code (opus) | with | handed over | passes | $1.50 |
| ${c} | ${GLM_NAME} | without | handed over | fails, passes | $1.25 |
| ${d} | ${GLM_NAME} | with | handed over | passes | $1.50 |

Measurements of 4 features.

Nobody reviewed or merged these pull requests, so nothing after the hand-over is measured.`);
  });

  it("reports a pairing that isn't set up as skipped, never as passed, and still measures the others", async () => {
    const { failed, lines, did, text } = await trial({
      machine: machine({ models: (tool) => (tool === "opencode" ? ["opencode/deepseek-v4.1-flash-free"] : undefined) }),
    });

    expect(failed).toBe(0);
    expect(lines[0]).toBe(
      `- ${GLM_NAME}: skipped (OpenCode doesn't offer openrouter/z-ai/glm-5.3-flash on this machine: set up openrouter in it first)`,
    );
    expect(lines.filter((line) => line.startsWith("✓")).every((line) => line.startsWith("✓ claude-code (opus)"))).toBe(
      true,
    );
    expect(did.filter((step) => step.startsWith("build"))).toEqual([
      "build 0-claude-plain on opus",
      "build 1-claude-structured on opus",
    ]);
    expect(text).not.toMatch(/\| .* \| opencode/);
  });

  it("starts nothing when no pairing is set up", async () => {
    const { failed, lines, did } = await trial({ machine: machine({ tools: [], installed: () => false }) });

    expect(failed).toBe(0);
    expect(lines).toEqual([
      "- claude-code (opus): skipped (Claude Code isn't installed)",
      `- ${GLM_NAME}: skipped (OpenCode isn't installed)`,
    ]);
    expect(did).toEqual([]);
  });

  it("reports every pairing as skipped when .env names no sandbox", async () => {
    const { failed, lines, did } = await trial({ sandbox: undefined });

    expect(failed).toBe(0);
    expect(lines).toEqual([
      "- claude-code (opus): skipped (no .env names a sandbox repository: see CONTRIBUTING.md)",
      `- ${GLM_NAME}: skipped (no .env names a sandbox repository: see CONTRIBUTING.md)`,
    ]);
    expect(did).toEqual([]);
  });

  it("fails for a build that wasn't handed over, and measures it all the same", async () => {
    const { failed, lines, did, published, text } = await trial({
      wrong: (one) =>
        one.tool === "opencode" && !one.structured ? "the last review didn't pass\nSee the comments." : undefined,
      session: (one) => ({ code: 0, output: `It blocked ${one.item}.\nmade-up-token` }),
    });

    expect(failed).toBe(1);
    expect(lines).toContain(
      `✗ ${GLM_NAME}, without the extra structure: the build skill took the item from ready to a pull request a person can review: the last review didn't pass\nSee the comments.`,
    );
    expect(lines).toContain(`It blocked ${published[2]?.item}.\n[token]`);
    expect(text).toContain(
      `| ${published[2]?.item} | ${GLM_NAME} | without | not handed over: the last review didn't pass | fails, passes | not measured |`,
    );
    expect(did).toContain("measure 4");
  });

  it("doesn't look at the hand-over of a session that ended with an error", async () => {
    const { failed, did, text } = await trial({
      pairings: [CLAUDE],
      session: (one) => ({ code: one.structured ? 0 : 1, output: "" }),
    });

    expect(failed).toBe(1);
    expect(did).not.toContain("check 0-claude-plain built by claude");
    expect(did).toContain("check 1-claude-structured built by claude");
    expect(text).toContain("| without | not handed over: exit code 1 |");
  });

  it("fails without the token in what it prints when the sandbox can't be reached, and still cleans up", async () => {
    const { failed, lines, did } = await trial({
      publish: async () => {
        throw new Error("GitHub answered 401 to made-up-token");
      },
    });

    expect(failed).toBe(1);
    expect(lines.at(-1)).toBe("✗ the pairing trial: ran in the sandbox: GitHub answered 401 to [token]");
    expect(did.filter((step) => step.startsWith("build"))).toEqual([]);
    expect(did.at(-1)).toBe("cleanup 4");
  });

  it("fails when it couldn't take everything back out of the sandbox", async () => {
    const { failed, lines } = await trial({ left: ["the branch hum/P4FA9C10-1 (GitHub answered 500)"] });

    expect(failed).toBe(1);
    expect(lines.at(-1)).toBe(
      "✗ the pairing trial: cleaned up after itself: left the branch hum/P4FA9C10-1 (GitHub answered 500)",
    );
  });

  it("leaves the sandbox as it is with --keep, and says what it left", async () => {
    const { did, lines, published } = await trial({ keep: true, pairings: [CLAUDE] });

    expect(did.some((step) => step.startsWith("cleanup"))).toBe(false);
    expect(lines.at(-1)).toMatch(
      new RegExp(
        `^Left in sandbox-owner/sandbox: trials/\\d{14}-[0-9a-f]{6}, the branches ${published.map((one) => one.branch).join(", ")} and their issues\\.$`,
      ),
    );
  });
});

describe("the builds side by side", () => {
  it("keep a table's shape whatever a build's outcome says", () => {
    const [one] = planPairings([CLAUDE], []).trials;
    if (one === undefined) throw new Error("No build was planned.");

    const table = sideBySide([{ trial: one, wrong: "CI fails on the last commit: lint | test", costUsd: 0 }], []);

    expect(table.split("\n")[2]).toBe(
      `| ${one.item} | claude-code (opus) | without | not handed over: CI fails on the last commit: lint \\| test | no review | $0.00 |`,
    );
  });
});
