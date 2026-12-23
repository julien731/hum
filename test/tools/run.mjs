// npm run test:tools — runs each skill below from this working copy in every installed agent tool,
// then checks that the hooks do their part in a session on an item's branch.
//
// Local only: it calls real models with your own logins, so it never runs in CI.
// Nothing in your own tool configuration is changed:
//   - Claude Code loads the plugin with --plugin-dir.
//   - Codex CLI gets a temporary CODEX_HOME that links to your login and holds a local marketplace.
//   - OpenCode runs in a temporary project whose opencode.json points at the plugin.
// A tool that isn't installed is reported as skipped, never as passed.
//
// Options: --only claude|codex|opencode   --keep (keep the temporary folders for inspection)

import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const plugin = join(root, "plugin");
const TIMEOUT_MS = 4 * 60 * 1000;
// Only the CLI prints a skill's marker; finding it in a tool's output proves the skill ran the
// bundled CLI. Each skill runs in an empty folder, where `hum next` has no project to open.
const SKILLS = [
  { name: "doctor", marker: /Hum \S+: a development copy/ },
  { name: "next", marker: /There is no hum\/ folder here/ },
];

const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : undefined;
const keep = args.includes("--keep");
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

function run(command, commandArgs, options = {}) {
  const env = { ...(options.env ?? process.env) };
  for (const name of SESSION_VARIABLES) delete env[name];
  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, { stdio: ["ignore", "pipe", "pipe"], ...options, env });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    const timer = setTimeout(() => {
      output += "\n[timed out]";
      child.kill("SIGTERM");
    }, TIMEOUT_MS);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

/** Codex CLI's temporary home, with this working copy installed from a local marketplace. Set up once. */
let codexHome;
async function codexEnv() {
  if (codexHome) return codexHome;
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
  codexHome = { env };
  return codexHome;
}

// Each tool says how to call a skill, and how to send a prompt to a headless session in a folder.
// `shell` lets the session run commands and write in that folder; `trustHooks` is Codex CLI's flag
// to run a plugin's hooks nobody has trusted yet, which the other two tools don't ask for.
const TOOLS = {
  claude: {
    skill: (name) => `/hum:${name}`,
    prompt(cwd, text, { shell = false } = {}) {
      const allow = shell ? ["--allowedTools", "Bash"] : [];
      return run(
        "claude",
        [
          "-p",
          text,
          "--plugin-dir",
          plugin,
          "--model",
          "haiku",
          "--output-format",
          "stream-json",
          "--verbose",
          ...allow,
        ],
        { cwd },
      );
    },
  },

  codex: {
    skill: (name) => `$hum:${name}`,
    async prompt(cwd, text, { shell = false, trustHooks = true } = {}) {
      const home = await codexEnv();
      if (home.failed) return home.failed;
      const flags = [
        ...(shell ? ["-s", "workspace-write"] : []),
        ...(trustHooks ? ["--dangerously-bypass-hook-trust"] : []),
      ];
      return run("codex", ["exec", "--skip-git-repo-check", "--json", ...flags, text], { env: home.env, cwd });
    },
  },

  opencode: {
    skill: (name) => `Use the hum-${name} skill.`,
    prompt(cwd, text) {
      writeFileSync(join(cwd, "opencode.json"), JSON.stringify({ plugins: [plugin] }));
      return run("opencode", ["run", "--standalone", "--auto", "--archived", "--format", "json", text], { cwd });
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

for (const [name, tool] of Object.entries(TOOLS)) {
  if (only && only !== name) continue;
  if (!installed(name)) {
    console.log(`- ${name}: skipped (not installed)`);
    continue;
  }
  for (const skill of SKILLS) {
    process.stdout.write(`… ${name}: running the ${skill.name} skill\n`);
    const { code, output } = await tool.prompt(temp(name), tool.skill(skill.name));
    const found = skill.marker.test(output);
    report(
      code === 0 && found,
      name,
      `the ${skill.name} skill ran the bundled CLI`,
      `exit code ${code}, CLI output ${found ? "found" : "not found"}`,
      output,
    );
  }
  for (const hooks of HOOK_CASES) {
    if (hooks.only && hooks.only !== name) continue;
    process.stdout.write(`… ${name}: checking that a hook ${hooks.name}\n`);
    const cwd = hooks.checkout();
    const { code, output } = await tool.prompt(cwd, hooks.prompt, hooks.options);
    const wrong = code === 0 ? hooks.check({ cwd, output }) : `exit code ${code}`;
    report(wrong === undefined, name, `a hook ${hooks.name}`, wrong, output);
  }
}

if (keep) console.log(`Temporary folders kept:\n${temps.join("\n")}`);
else for (const dir of temps) rmSync(dir, { recursive: true, force: true });
process.exitCode = failed > 0 ? 1 : 0;
