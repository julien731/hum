// npm run test:pairings — the pairing trial: each pairing of agent tool and model `.env` lists, or
// Claude in Claude Code and GLM in OpenCode through OpenRouter when it lists none, builds the trial
// project's item in the sandbox repository, once without and once with the extra structure. The
// builds are then printed side by side, as `hum metrics` measures them. See trial.mjs and
// docs/measurements.md.
//
// Local only: it calls real models with your own logins and your own keys, for two whole builds for
// each pairing, so it never runs in CI. A pairing whose tool isn't installed, or whose model its tool
// doesn't offer on this machine, is reported as skipped, never as passed, and so is every pairing
// when `.env` names no sandbox.
//
// A session that builds an item edits files, commits and pushes, so it runs without its tool's
// sandbox, in a temporary clone of the sandbox repository, and the sandbox's token is the only GitHub
// token in its environment. It still runs as you: what your account can reach on this machine, it can.
//
// Options: --keep (keep the temporary folders, and what the trial left in the sandbox, for inspection)

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build as bundle } from "esbuild";
import { openSandbox, readModels, readSandbox, TOOL_IDS } from "../tools/trial.mjs";
import { buildSessions } from "./sessions.mjs";
import { readPairings, runTrial } from "./trial.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const plugin = join(root, "plugin");
const script = join(plugin, "scripts/hum.js");
// A build goes on through its review and its QA pass, each a run of its own.
const BUILD_TIMEOUT_MS = 50 * 60 * 1000;
const COMMANDS = ["claude", "codex", "opencode"];

const keep = process.argv.includes("--keep");
const temps = [];
function temp(name) {
  const dir = mkdtempSync(join(tmpdir(), `hum-pairings-${name}-`));
  temps.push(dir);
  return dir;
}

function answerOf(command, args) {
  try {
    return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 30_000 });
  } catch {
    return undefined;
  }
}

const versions = Object.fromEntries(COMMANDS.map((command) => [command, answerOf(command, ["--version"])?.trim()]));
const machine = {
  tools: COMMANDS.filter((command) => versions[command] !== undefined),
  installed: (command) => versions[command] !== undefined,
  // Only OpenCode runs models of more than one provider, and lists the ones it is set up for.
  models: (tool) =>
    tool === "opencode"
      ? answerOf("opencode", ["models"])
          ?.split("\n")
          .map((line) => line.trim())
      : undefined,
};

/** How Hum runs an agent tool and reads what its session reported, bundled from this working copy. */
async function loadAgents() {
  const outfile = join(temp("agents"), "agents.mjs");
  await bundle({
    stdin: {
      contents: 'export { runToEnd } from "./local.js";\nexport { parseRun } from "./parse.js";\n',
      resolveDir: join(root, "src/agents"),
      loader: "ts",
    },
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    logLevel: "warning",
  });
  return import(pathToFileURL(outfile).href);
}

execFileSync("node", [join(root, "tools/build.mjs")], { stdio: "inherit" });
const { parseRun, runToEnd } = await loadAgents();
const start = buildSessions({ plugin, temp, runToEnd });
const sandbox = readSandbox(root);
const pairings = readPairings(root);

console.log(`The pairing trial, ${new Date().toISOString().slice(0, 10)}`);
console.log(
  `Hum ${answerOf("node", [script, "--version"])?.trim()} at ${answerOf("git", ["-C", root, "rev-parse", "--short", "HEAD"])?.trim()}`,
);
for (const command of machine.tools) console.log(`${command}: ${versions[command]}`);
console.log("");

const failed = await runTrial({
  pairings,
  machine,
  sandbox,
  keep,
  print: (line) => console.log(line),
  open: (run) => openSandbox({ root, ...sandbox, models: readModels(root), run, script, temp }),
  async build(box, trial) {
    const session = await start({
      tool: trial.tool,
      model: trial.model,
      item: trial.item,
      cwd: box.checkout(trial, trial.name),
      env: box.env,
      timeoutMs: BUILD_TIMEOUT_MS,
    });
    const { costUsd } = parseRun(TOOL_IDS[trial.tool], session.code, session.stdout);
    return { code: session.code, output: session.output, costUsd };
  },
  /** One read of the control room answers for every build: they share the sandbox. */
  async measure(box, trials) {
    const cwd = box.checkout(trials[0], "metrics");
    const features = trials.map((trial) => trial.feature);
    const hum = (...args) =>
      execFileSync("node", [script, "metrics", ...features, ...args], { cwd, env: box.env, encoding: "utf8" });
    return { text: hum(), items: JSON.parse(hum("--json")).items };
  },
});

if (keep) console.log(`Temporary folders kept:\n${temps.join("\n")}`);
else for (const dir of temps) rmSync(dir, { recursive: true, force: true });
process.exitCode = failed > 0 ? 1 : 0;
