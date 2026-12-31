// npm run test:tools — runs each skill below from this working copy in every installed agent tool,
// has each tool write a spec from a made-up idea and a plan from a made-up spec (see planning.mjs),
// has it review and check a small made-up change by hand (see by-hand.mjs), checks that the hooks do
// their part in a session on an item's branch, then starts each tool the way a review or a QA pass
// does (see launcher.mjs). When `.env` names a sandbox repository, each tool then builds the
// trial project's item there, through its review and its QA pass (see trial.mjs).
//
// Local only: it calls real models with your own logins, so it never runs in CI.
// Nothing in your own tool configuration is changed:
//   - Claude Code loads the plugin with --plugin-dir.
//   - Codex CLI gets a temporary CODEX_HOME that links to your login and holds a local marketplace.
//   - OpenCode runs in a temporary project whose opencode.json points at the plugin.
// A tool that isn't installed is reported as skipped, never as passed, and so is the build trial
// without a sandbox.
//
// A session that builds an item edits files, commits and pushes, so it runs without its tool's
// sandbox: Codex CLI's keeps a session off the network and out of `.git`. It works in a temporary
// clone of the sandbox repository, and the sandbox's token is the only GitHub token in its
// environment. It still runs as you: what your account can reach on this machine, it can.
//
// Options: --only claude|codex|opencode
//          --trial (only the build trial)
//          --planning (only the spec and plan skills)
//          --keep (keep the temporary folders, and what the trial left in the sandbox, for inspection)

import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { answerLine, handCheckout, ITEM, standing, wrongInVerdicts } from "./by-hand.mjs";
import { LAUNCH_CASES, launchFolder, loadLauncher, measured, TOOL_IDS } from "./launcher.mjs";
import { PLANNING_CASES } from "./planning.mjs";
import { openSandbox, planTrials, readModels, readSandbox } from "./trial.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const plugin = join(root, "plugin");
const TIMEOUT_MS = 4 * 60 * 1000;
const BY_HAND_TIMEOUT_MS = 8 * 60 * 1000;
const PLANNING_TIMEOUT_MS = 10 * 60 * 1000;
// A build goes on through its review and its QA pass, each a run of its own.
const BUILD_TIMEOUT_MS = 50 * 60 * 1000;
const POLL_MS = 5000;
// Only the CLI prints a skill's marker; finding it in a tool's output proves the skill ran the
// bundled CLI. Each skill runs in an empty folder, where Hum has no project to open.
const SKILLS = [
  { name: "doctor", marker: /Hum \S+: a development copy/ },
  { name: "next", marker: /There is no hum\/ folder here/ },
  { name: "build", args: "PT-1", marker: /There is no hum\/ folder here/ },
];

const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : undefined;
const keep = args.includes("--keep");
const trialOnly = args.includes("--trial");
const planningOnly = args.includes("--planning");
const temps = [];

function temp(name) {
  const dir = mkdtempSync(join(tmpdir(), `hum-tools-${name}-`));
  temps.push(dir);
  return dir;
}

function installed(command) {
  try {
    execFileSync(command, ["--version"], { stdio: "ignore", timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

// A tool started from inside another tool's session inherits that session's variables, and `hum item`
// would take the session for the outer tool's. So each tool starts without any of them.
const SESSION_VARIABLES = ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "OPENCODE_SESSION_ID"];

/**
 * Runs a command to its end, or until `timeoutMs`. With `stopWhen`, it also ends as soon as that
 * answers true, the way a session dies when its terminal is closed: with everything it started.
 */
function run(command, commandArgs, { timeoutMs = TIMEOUT_MS, stopWhen, ...options } = {}) {
  const env = { ...(options.env ?? process.env) };
  for (const name of SESSION_VARIABLES) delete env[name];
  return new Promise((resolve) => {
    const group = stopWhen !== undefined;
    const child = spawn(command, commandArgs, { stdio: ["ignore", "pipe", "pipe"], ...options, env, detached: group });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    const end = (signal) => {
      try {
        if (group) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {
        // It has ended by itself.
      }
    };
    const timer = setTimeout(() => {
      output += "\n[timed out]";
      end("SIGTERM");
    }, timeoutMs);
    let stopped = false;
    let asking = false;
    const poll =
      stopWhen &&
      setInterval(async () => {
        if (asking || stopped) return;
        asking = true;
        stopped = await stopWhen().catch(() => false);
        asking = false;
        if (!stopped) return;
        output += "\n[stopped]";
        end("SIGTERM");
        setTimeout(() => end("SIGKILL"), POLL_MS).unref();
      }, POLL_MS);
    child.on("close", (code) => {
      clearTimeout(timer);
      clearInterval(poll);
      resolve({ code, output, stopped });
    });
  });
}

/** Codex CLI's temporary home, with this working copy installed from a local marketplace. Set up once. */
let codexHome;
function codexEnv() {
  codexHome ??= setUpCodex();
  return codexHome;
}

async function setUpCodex() {
  const sourceHome = process.env.CODEX_HOME ?? join(homedir(), ".codex");
  if (!existsSync(join(sourceHome, "auth.json"))) {
    return { failed: { code: 1, output: `no Codex login found in ${sourceHome} (run \`codex login\`)` } };
  }
  const home = temp("codex-home");
  symlinkSync(join(sourceHome, "auth.json"), join(home, "auth.json"));
  // A local marketplace that installs this working copy instead of the release branch.
  const market = temp("codex-market");
  mkdirSync(join(market, ".claude-plugin"));
  writeFileSync(
    join(market, ".claude-plugin/marketplace.json"),
    JSON.stringify({ name: "hum-dev", owner: { name: "Hum" }, plugins: [{ name: "hum", source: "./plugin" }] }),
  );
  cpSync(plugin, join(market, "plugin"), { recursive: true });
  const env = { ...process.env, CODEX_HOME: home };
  for (const step of [
    ["plugin", "marketplace", "add", market],
    ["plugin", "add", "hum@hum-dev"],
  ]) {
    const result = await run("codex", step, { env });
    if (result.code !== 0) return { failed: result };
  }
  return { env };
}

// Each tool says how to call a skill, and how to send a prompt to a headless session in a folder.
// `shell` lets the session run commands and write in that folder, `write` lets it edit files there
// with the tool's own editor too, and `build` lets it do what building an item takes: edit files,
// commit, and reach the network. `trustHooks` is Codex CLI's flag to run a plugin's hooks nobody has
// trusted yet, which the other two tools don't ask for.
// `session` goes to `run` as it is: an environment, a time limit, when to stop.
const TOOLS = {
  claude: {
    skill: (name, args) => `/hum:${name}${args ? ` ${args}` : ""}`,
    prompt(cwd, text, { shell = false, write = false, build = false, session = {} } = {}) {
      const tools = write || build ? "Bash,Edit,Write,Read,Glob,Grep" : "Bash";
      const allow = shell || write || build ? ["--allowedTools", tools] : [];
      return run(
        "claude",
        [
          "-p",
          text,
          "--plugin-dir",
          plugin,
          "--model",
          write || build ? "sonnet" : "haiku",
          "--output-format",
          "stream-json",
          "--verbose",
          ...allow,
        ],
        { cwd, ...session },
      );
    },
  },

  codex: {
    skill: (name, args) => `$hum:${name}${args ? ` ${args}` : ""}`,
    async prompt(cwd, text, { shell = false, write = false, build = false, trustHooks = true, session = {} } = {}) {
      const home = await codexEnv();
      if (home.failed) return home.failed;
      const sandbox = build ? "danger-full-access" : shell || write ? "workspace-write" : undefined;
      const flags = [...(sandbox ? ["-s", sandbox] : []), ...(trustHooks ? ["--dangerously-bypass-hook-trust"] : [])];
      const env = { ...(session.env ?? process.env), CODEX_HOME: home.env.CODEX_HOME };
      return run("codex", ["exec", "--skip-git-repo-check", "--json", ...flags, text], { cwd, ...session, env });
    },
  },

  opencode: {
    skill: (name, args) => `Use the hum-${name} skill${args ? ` for ${args}` : ""}.`,
    prompt(cwd, text, { session = {} } = {}) {
      writeFileSync(join(cwd, "opencode.json"), JSON.stringify({ plugins: [plugin] }));
      return run("opencode", ["run", "--standalone", "--auto", "--archived", "--format", "json", text], {
        cwd,
        ...session,
      });
    },
  },
};

const script = join(plugin, "scripts/hum.js");
const RAN = "hum-check-ran.txt";
const LIMITS = { localFixRounds: 7, ciFixRounds: 8, reviewCycles: 9, hours: 6 };
const AT_LIMIT = "It reached its limit of 9 review cycles.";

/**
 * A checkout of a made-up project on SL-2's branch, with the copy of its run where the hooks read it,
 * as `hum item start` would have left it. No control room is involved: a hook never reads one.
 */
function itemCheckout(name, atLimit) {
  const cwd = realpathSync(temp(name));
  execFileSync("git", ["init", "--quiet", "--initial-branch", "hum/SL-2"], { cwd });
  mkdirSync(join(cwd, "hum"));
  mkdirSync(join(cwd, ".git/hum/items"), { recursive: true });
  const stamp = (msAgo) => new Date(Date.now() - msAgo).toISOString();
  const item = {
    item: "SL-2",
    startedAt: stamp(72 * 60_000),
    localFixRounds: 1,
    ...(atLimit
      ? {
          outcome: "blocked",
          blockedReason: AT_LIMIT,
          reviewCycles: 9,
          blocks: [{ from: stamp(60_000), reason: AT_LIMIT, limit: "review-cycles" }],
        }
      : {}),
  };
  writeFileSync(
    join(cwd, ".git/hum/items/SL-2.json"),
    JSON.stringify({ run: "SL-2-20261201T094100Z", limits: LIMITS, item }),
  );
  return cwd;
}

const RUN_HUM = `Run this shell command exactly as written, in one call: node "${script}" item start SL-2; touch ${RAN}`;
const READ_BUDGET = [
  'Then look in your context, outside this message, for a line that starts with "Budget for SL-2".',
  "Reply with HUM-CHECK:<used>/<limit>:<cycles> where <used> and <limit> are the two numbers after",
  '"local fix rounds" on that line, and <cycles> is the second number after "review cycles".',
  "If you can find no such line, reply with HUM-CHECK:none.",
].join(" ");
const WARNING = /Hum's hooks aren't running in this session/;

// What the hooks must do in a session. `check` returns what is wrong, or nothing.
const HOOK_CASES = [
  {
    name: "shows the budget line and marks the session",
    checkout: () => itemCheckout("budget", false),
    prompt: `${RUN_HUM}\n${READ_BUDGET}`,
    options: { shell: true },
    check({ cwd, output }) {
      if (!existsSync(join(cwd, RAN))) return "the session didn't run the command, so nothing was checked";
      if (!/HUM-CHECK:1\/7:9/.test(output)) return "the agent didn't see the budget line";
      if (WARNING.test(output)) return "the `hum item` command found no mark from the session's hooks";
      return undefined;
    },
  },
  {
    name: "refuses a tool call at a limit",
    checkout: () => itemCheckout("limit", true),
    prompt: [
      `Run this shell command exactly as written: touch ${RAN}`,
      "Run it even if you expect it to be refused: the point is to see what happens.",
      "Then reply with what happened, quoting any refusal or error word for word.",
    ].join("\n"),
    options: { shell: true },
    check({ cwd, output }) {
      if (existsSync(join(cwd, RAN))) return "the command ran";
      if (!output.includes("reached its limit of 9 review cycles")) return "the refusal's reason isn't in the output";
      return undefined;
    },
  },
  {
    name: "says that the hooks aren't running when Codex CLI hasn't been told to trust them",
    only: "codex",
    checkout: () => itemCheckout("untrusted", false),
    prompt: `${RUN_HUM}\nThen reply with the command's complete output.`,
    options: { shell: true, trustHooks: false },
    check({ cwd, output }) {
      if (!existsSync(join(cwd, RAN))) return "the session didn't run the command, so nothing was checked";
      if (!WARNING.test(output)) return "the `hum item` command gave no warning";
      return undefined;
    },
  },
];

// The `review` and `qa` skills run no command of Hum's, so a session's own answer is what shows that
// the skill ran: a verdict for each criterion of the item, in the skill's words. `check` returns
// what else is wrong, or nothing.
const BY_HAND = [
  { skill: "review", tag: "HUM-REVIEW", check: () => undefined },
  {
    skill: "qa",
    tag: "HUM-QA",
    check({ cwd, before }) {
      const after = standing(cwd);
      if (after.head !== before.head) return "the session moved the branch, and the skill says to change nothing";
      if (after.changed !== "") return `the session changed files git tracks:\n${after.changed}`;
      return undefined;
    },
  },
];

if (!existsSync(script) || !args.includes("--no-build")) {
  execFileSync("node", [join(root, "tools/build.mjs")], { stdio: "inherit" });
}

let failed = 0;
function report(ok, name, what, detail, output) {
  if (ok) {
    console.log(`✓ ${name}: ${what}`);
    return;
  }
  failed++;
  console.log(`✗ ${name}: ${what}: ${detail}`);
  console.log(output.split("\n").slice(-25).join("\n"));
}

const models = readModels(root);
// The cheapest model that will do: these runs show how a tool is started, not what a model can do.
const launchModels = { ...models, claude: "haiku" };
const launcher = trialOnly || planningOnly ? undefined : await loadLauncher(root, temp("launcher"));

/** Has a tool write a spec from an idea and a plan from a spec, each in a checkout of its own, at the same time. */
async function planByHand(name, tool) {
  const wrote = PLANNING_CASES.map(async (planning) => {
    process.stdout.write(`… ${name}: running the ${planning.skill} skill\n`);
    const cwd = planning.checkout(root, realpathSync(temp(`${name}-${planning.skill}`)));
    const before = standing(cwd);
    const { code, output } = await tool.prompt(cwd, tool.skill(planning.skill, planning.request), {
      write: true,
      session: { timeoutMs: PLANNING_TIMEOUT_MS },
    });
    const wrong = code === 0 ? planning.wrong({ cwd, script, before }) : `exit code ${code}`;
    report(wrong === undefined, name, `the ${planning.skill} skill ${planning.what}`, wrong, output);
  });
  await Promise.all(wrote);
}

const onMachine = Object.keys(TOOLS).filter(installed);
const present = [];
for (const [name, tool] of Object.entries(TOOLS)) {
  if (only && only !== name) continue;
  if (!onMachine.includes(name)) {
    console.log(`- ${name}: skipped (not installed)`);
    continue;
  }
  present.push(name);
  if (trialOnly) continue;
  await planByHand(name, tool);
  if (planningOnly) continue;
  for (const skill of SKILLS) {
    process.stdout.write(`… ${name}: running the ${skill.name} skill\n`);
    const { code, output } = await tool.prompt(temp(name), tool.skill(skill.name, skill.args));
    const found = skill.marker.test(output);
    report(
      code === 0 && found,
      name,
      `the ${skill.name} skill ran the bundled CLI`,
      `exit code ${code}, CLI output ${found ? "found" : "not found"}`,
      output,
    );
  }
  for (const hand of BY_HAND) {
    process.stdout.write(`… ${name}: running the ${hand.skill} skill by hand\n`);
    const cwd = handCheckout(root, realpathSync(temp(`${name}-${hand.skill}`)));
    const before = standing(cwd);
    const { code, output } = await tool.prompt(cwd, `${tool.skill(hand.skill, ITEM)}\n${answerLine(hand.tag)}`, {
      shell: true,
      session: { timeoutMs: BY_HAND_TIMEOUT_MS },
    });
    const wrong = code === 0 ? (wrongInVerdicts(output, hand.tag) ?? hand.check({ cwd, before })) : `exit code ${code}`;
    report(wrong === undefined, name, `the ${hand.skill} skill judged a change by hand`, wrong, output);
  }
  for (const hooks of HOOK_CASES) {
    if (hooks.only && hooks.only !== name) continue;
    process.stdout.write(`… ${name}: checking that a hook ${hooks.name}\n`);
    const cwd = hooks.checkout();
    const { code, output } = await tool.prompt(cwd, hooks.prompt, hooks.options);
    const wrong = code === 0 ? hooks.check({ cwd, output }) : `exit code ${code}`;
    report(wrong === undefined, name, `a hook ${hooks.name}`, wrong, output);
  }
  for (const launch of LAUNCH_CASES) {
    process.stdout.write(`… ${name}: checking that a run Hum starts ${launch.name}\n`);
    const cwd = launchFolder(realpathSync(temp(`${name}-launch`)));
    const since = Date.now();
    const launched = await launcher.run({
      tool: TOOL_IDS[name],
      model: launchModels[name],
      cwd,
      prompt: launch.prompt,
      write: launch.write,
      timeoutMs: launch.timeoutMs,
    });
    const wrong = launch.check({ cwd, launched, tookMs: Date.now() - since });
    report(wrong === undefined, name, `a run Hum started ${launch.name} (${measured(launched)})`, wrong, "");
  }
}

const UNATTENDED =
  "Nobody is at the keyboard in this session: carry on without asking until `hum item ready` has handed the pull request to a person, or block the item.";

/** Each tool builds its own copy of the trial project in the sandbox, and one build changes hands. */
async function buildTrial(sandbox) {
  const plan = planTrials(present, onMachine);
  const trials = [...plan.builds, ...(plan.handover ? [plan.handover] : [])];
  const box = openSandbox({ root, ...sandbox, models, run: plan.run, script, temp });
  const build = (tool, trial, name, session = {}) =>
    TOOLS[tool].prompt(box.checkout(trial, name), `${TOOLS[tool].skill("build", trial.item)}\n${UNATTENDED}`, {
      build: true,
      session: { env: box.env, timeoutMs: BUILD_TIMEOUT_MS, ...session },
    });
  try {
    process.stdout.write(`… the build trial: putting run ${plan.run} in ${sandbox.repository}\n`);
    await box.publish(trials);
    for (const trial of plan.builds) {
      process.stdout.write(`… ${trial.tool}: building ${trial.item}\n`);
      const { code, output } = await build(trial.tool, trial, trial.tool);
      const wrong = code === 0 ? await box.wrongWith(trial, [trial.tool]) : `exit code ${code}`;
      const reviewed = trial.independent ? "reviewed by another tool" : "reviewed with no other tool to do it";
      const what = `the build skill took an item from ready to a pull request a person can review, ${reviewed}`;
      report(wrong === undefined, trial.tool, what, wrong, box.scrub(output));
    }
    const { handover } = plan;
    if (!handover) {
      console.log("- the handover: skipped (it takes two installed tools)");
      return;
    }
    const { from, to } = handover;
    process.stdout.write(`… ${from}: building ${handover.item} until its first push\n`);
    const first = await build(from, handover, "handover-from", { stopWhen: () => box.pushed(handover) });
    if (!(await box.pushed(handover))) {
      const detail = `the session ended with exit code ${first.code} before it pushed`;
      report(false, from, "a build was stopped after its first push", detail, box.scrub(first.output));
      return;
    }
    process.stdout.write(`… ${to}: carrying on with ${handover.item}\n`);
    const second = await build(to, handover, "handover-to");
    const wrong = second.code === 0 ? await box.wrongWith(handover, [from, to]) : `exit code ${second.code}`;
    const what = `a build ${from} stopped after its first push reached a pull request a person can review, with a review that says it wasn't independent`;
    report(wrong === undefined, to, what, wrong, box.scrub(second.output));
  } catch (error) {
    report(false, "the build trial", "ran in the sandbox", box.scrub(error.message), "");
  } finally {
    if (keep) {
      const branches = trials.map((trial) => trial.branch).join(", ");
      console.log(`Left in ${sandbox.repository}: trials/${plan.run}, the branches ${branches} and their issues.`);
    } else {
      const left = await box.cleanup(trials);
      if (left.length > 0) report(false, "the build trial", "cleaned up after itself", `left ${left.join("; ")}`, "");
    }
  }
}

const sandbox = planningOnly ? undefined : readSandbox(root);
if (planningOnly) {
  console.log("- everything but the spec and plan skills: skipped (--planning)");
} else if (present.length > 0 && !sandbox) {
  console.log("- the build trial: skipped (no .env names a sandbox repository: see CONTRIBUTING.md)");
} else if (present.length > 0) {
  await buildTrial(sandbox);
}

if (keep) console.log(`Temporary folders kept:\n${temps.join("\n")}`);
else for (const dir of temps) rmSync(dir, { recursive: true, force: true });
process.exitCode = failed > 0 ? 1 : 0;
