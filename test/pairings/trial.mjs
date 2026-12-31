// What `npm run test:pairings` does: each pairing of agent tool and model builds the trial project's
// item (test/fixtures/trial-project/) in the sandbox repository `.env` names, once on the build
// skill's main text and once with the extra structure, and the builds are printed side by side as
// `hum metrics` measures them (M2/BR-10, M2/BR-11).
//
// A build is a session with nobody in it, started through its tool's headless mode, that runs the
// build skill to the end: its checks, its review, its QA pass and its hand-over. Each build has a
// copy of the project of its own in the sandbox (see test/tools/trial.mjs), so its measurements are
// its own, and the review and the QA pass run on the same models for every pairing.
//
// Everything that reaches a model, GitHub or the disk comes in from run.mjs, so that the order of
// work and what gets printed can be tested with none of them.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { REVIEWERS, TOOL_IDS } from "../tools/trial.mjs";

/** The pairings measured when `.env` lists none: Claude in Claude Code, and GLM in OpenCode through OpenRouter. */
export const DEFAULT_PAIRINGS = "claude-code=opus,opencode=openrouter/z-ai/glm-5.3-flash";
export const PAIRINGS_VARIABLE = "HUM_TEST_PAIRINGS";

const TOOL_NAMES = { claude: "Claude Code", codex: "Codex CLI", opencode: "OpenCode" };
const COMMANDS = { claude: "claude", codex: "codex", opencode: "opencode" };
const STRUCTURE_FILES = ["plan-template", "step-list", "reasoning"];
const VARIANTS = [
  { structured: false, word: "plain", words: "without the extra structure" },
  { structured: true, word: "structured", words: "with the extra structure" },
];

/** A pairing the way `hum metrics` names one. */
export const pairingName = ({ tool, model }) => `${TOOL_IDS[tool]} (${model})`;

/**
 * The pairings a list names: `<tool>=<model>` entries with commas between them, where the tool is
 * named as in hum/config.yaml and the model as that tool names it.
 */
export function parsePairings(list) {
  const pairings = list
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")
    .map((entry) => {
      const at = entry.indexOf("=");
      const id = entry.slice(0, Math.max(at, 0)).trim();
      const model = entry.slice(at + 1).trim();
      const tool = Object.keys(TOOL_IDS).find((name) => TOOL_IDS[name] === id);
      if (tool === undefined || model === "" || /\s/.test(model)) {
        throw new Error(
          `${PAIRINGS_VARIABLE} holds "${entry}", which isn't a pairing. Write each one as <tool>=<model>, with ${Object.values(TOOL_IDS).join(", ")} for the tool.`,
        );
      }
      return { tool, model };
    });
  const names = pairings.map(pairingName);
  const twice = names.find((name, index) => names.indexOf(name) !== index);
  if (twice !== undefined) throw new Error(`${PAIRINGS_VARIABLE} lists ${twice} twice.`);
  if (pairings.length === 0) throw new Error(`${PAIRINGS_VARIABLE} lists no pairing.`);
  return pairings;
}

/** The pairings `.env` lists, or the default ones. Only the file in this checkout counts. */
export function readPairings(root) {
  const file = join(root, ".env");
  const asked = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  return parsePairings(asked[PAIRINGS_VARIABLE] || DEFAULT_PAIRINGS);
}

/**
 * Why a pairing can't build on this machine, or undefined when it can. `machine.installed` says
 * whether a command is there, and `machine.models` lists the models a tool offers, or answers
 * undefined for a tool that can't say.
 */
export function notSetUp(pairing, machine) {
  const { tool, model } = pairing;
  if (!machine.installed(COMMANDS[tool])) return `${TOOL_NAMES[tool]} isn't installed`;
  const offered = machine.models(tool);
  if (offered !== undefined && !offered.includes(model)) {
    const provider = model.includes("/") ? model.slice(0, model.indexOf("/")) : "its provider";
    return `${TOOL_NAMES[tool]} doesn't offer ${model} on this machine: set up ${provider} in it first`;
  }
  return undefined;
}

/** The `structure` section that points a tool's build session at every file of extra structure. */
export function structureSettings(tool) {
  return [
    "structure:",
    "  - role: strong-reasoning",
    `    tool: ${TOOL_IDS[tool]}`,
    `    files: [${STRUCTURE_FILES.join(", ")}]`,
    "",
  ].join("\n");
}

/**
 * A run's ID and its builds: two for each pairing, the plain one first. `onMachine` names the tools
 * this machine has: a build's review is independent when the tool that reviews it is there.
 */
export function planPairings(pairings, onMachine) {
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const random = randomBytes(3).toString("hex");
  const builds = pairings.flatMap((pairing) => VARIANTS.map((variant) => ({ pairing, variant })));
  return {
    run: `${stamp}-${random}`,
    trials: builds.map(({ pairing, variant }, index) => {
      const key = `P${random.toUpperCase()}${index}`;
      return {
        ...pairing,
        structured: variant.structured,
        name: `${index}-${pairing.tool}-${variant.word}`,
        key,
        item: `${key}-1`,
        feature: `pairing-${random}-${index}`,
        branch: `hum/${key}-1`,
        otherFamily: true,
        independent: onMachine.includes(REVIEWERS[pairing.tool]),
        ...(variant.structured ? { settings: structureSettings(pairing.tool) } : {}),
      };
    }),
  };
}

const variantOf = (trial) => VARIANTS.find((variant) => variant.structured === trial.structured);
const cell = (text) =>
  String(text)
    .replaceAll("|", "\\|")
    .replace(/\s*\n\s*/g, " ");
const row = (cells) => `| ${cells.map(cell).join(" | ")} |`;

/** What a tool's session said it cost. A build session's cost is in no run record: only its tool reports it. */
const costWords = (costUsd) => (costUsd === undefined ? "not measured" : `$${costUsd.toFixed(2)}`);

/**
 * The builds next to each other, as a Markdown table that reads in a terminal too. `measured` holds
 * the items of `hum metrics --json`, and each build says what its session cost and what was wrong
 * with its hand-over, if anything.
 */
export function sideBySide(builds, measured) {
  const header = ["Item", "Built by", "Extra structure", "Outcome", "Strict review results", "Build session cost"];
  return [
    row(header),
    row(header.map(() => "---")),
    ...builds.map(({ trial, wrong, costUsd }) => {
      const results = measured.find((item) => item.item === trial.item)?.reviewResults ?? [];
      return row([
        trial.item,
        pairingName(trial),
        trial.structured ? "with" : "without",
        wrong === undefined ? "handed over" : `not handed over: ${wrong.split("\n")[0]}`,
        results.length === 0 ? "no review" : results.join(", "),
        costWords(costUsd),
      ]);
    }),
  ].join("\n");
}

/** The pairings that can build here. The others are said to be skipped, and so are all of them without a sandbox. */
function setUp(pairings, machine, sandbox, print) {
  const ready = [];
  for (const pairing of pairings) {
    const why = notSetUp(pairing, machine);
    if (why === undefined) ready.push(pairing);
    else print(`- ${pairingName(pairing)}: skipped (${why})`);
  }
  if (sandbox !== undefined) return ready;
  for (const pairing of ready) {
    print(`- ${pairingName(pairing)}: skipped (no .env names a sandbox repository: see CONTRIBUTING.md)`);
  }
  return [];
}

/** Has each build run to its end, one after the other, and says how each ended. */
async function buildAll(box, trials, build, print, fail) {
  const builds = [];
  for (const trial of trials) {
    const name = `${pairingName(trial)}, ${variantOf(trial).words}`;
    print(`… ${name}: building ${trial.item}`);
    const session = await build(box, trial);
    const wrong = session.code === 0 ? await box.wrongWith(trial, [trial.tool]) : `exit code ${session.code}`;
    builds.push({ trial, wrong, costUsd: session.costUsd });
    const what = "the build skill took the item from ready to a pull request a person can review";
    if (wrong === undefined) print(`✓ ${name}: ${what}`);
    else fail(name, what, wrong, box.scrub(session.output));
  }
  return builds;
}

/**
 * Runs the trial. Returns how many of its steps failed: a pairing that isn't set up is skipped and
 * said to be, which is neither a failure nor a pass.
 *
 * - `machine`: see `notSetUp`, with `tools`, the agent tools installed.
 * - `sandbox`: the repository `.env` names, or undefined.
 * - `open(run)`: the sandbox for a run, as `openSandbox` gives it.
 * - `build(box, trial)`: has the trial's pairing build its item, and answers the session's exit
 *   `code`, its `output` and the `costUsd` its tool reported, if any.
 * - `measure(box, trials)`: `hum metrics` for the trials' features, as `{ text, items }`.
 */
export async function runTrial({ pairings, machine, sandbox, open, build, measure, print, keep = false }) {
  const ready = setUp(pairings, machine, sandbox, print);
  if (ready.length === 0) return 0;

  let failed = 0;
  const plan = planPairings(ready, machine.tools);
  const box = open(plan.run);
  const fail = (name, what, detail, output = "") => {
    failed++;
    print(`✗ ${name}: ${what}: ${detail}`);
    if (output !== "") print(output.split("\n").slice(-25).join("\n"));
  };
  try {
    print(`… the pairing trial: putting run ${plan.run} in ${sandbox.repository}`);
    await box.publish(plan.trials);
    const builds = await buildAll(box, plan.trials, build, print, fail);
    // A build that stopped short is measured all the same: where it stopped is a result.
    const measured = await measure(box, plan.trials);
    const table = sideBySide(builds, measured.items);
    print(["", `Pairing trial ${plan.run}`, "", table, "", box.scrub(measured.text).trimEnd(), ""].join("\n"));
    print("Nobody reviewed or merged these pull requests, so nothing after the hand-over is measured.");
  } catch (error) {
    fail("the pairing trial", "ran in the sandbox", box.scrub(error.message));
  } finally {
    if (keep) {
      const branches = plan.trials.map((trial) => trial.branch).join(", ");
      print(`Left in ${sandbox.repository}: trials/${plan.run}, the branches ${branches} and their issues.`);
    } else {
      const left = await box.cleanup(plan.trials);
      if (left.length > 0) fail("the pairing trial", "cleaned up after itself", `left ${left.join("; ")}`);
    }
  }
  return failed;
}
