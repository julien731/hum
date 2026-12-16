// npm run test:tools — runs each skill below from this working copy in every installed agent tool.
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
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

function run(command, commandArgs, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, { stdio: ["ignore", "pipe", "pipe"], ...options });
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

const TOOLS = {
  async claude(skill) {
    const cwd = temp("claude");
    return run(
      "claude",
      [
        "-p",
        "--plugin-dir",
        plugin,
        "--model",
        "haiku",
        "--output-format",
        "stream-json",
        "--verbose",
        `/hum:${skill}`,
      ],
      { cwd },
    );
  },

  async codex(skill) {
    const sourceHome = process.env.CODEX_HOME ?? join(homedir(), ".codex");
    if (!existsSync(join(sourceHome, "auth.json"))) {
      return { code: 1, output: `no Codex login found in ${sourceHome} (run \`codex login\`)` };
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
      if (result.code !== 0) return result;
    }
    return run("codex", ["exec", "--skip-git-repo-check", "--json", `$hum:${skill}`], { env, cwd: temp("codex") });
  },

  async opencode(skill) {
    const cwd = temp("opencode");
    writeFileSync(join(cwd, "opencode.json"), JSON.stringify({ plugins: [plugin] }));
    return run(
      "opencode",
      ["run", "--standalone", "--auto", "--archived", "--format", "json", `Use the hum-${skill} skill.`],
      { cwd },
    );
  },
};

if (!existsSync(join(plugin, "scripts/hum.js")) || !args.includes("--no-build")) {
  execFileSync("node", [join(root, "tools/build.mjs")], { stdio: "inherit" });
}

let failed = 0;
for (const [name, test] of Object.entries(TOOLS)) {
  if (only && only !== name) continue;
  if (!installed(name)) {
    console.log(`- ${name}: skipped (not installed)`);
    continue;
  }
  for (const skill of SKILLS) {
    process.stdout.write(`… ${name}: running the ${skill.name} skill\n`);
    const { code, output } = await test(skill.name);
    const found = skill.marker.test(output);
    if (code === 0 && found) {
      console.log(`✓ ${name}: the ${skill.name} skill ran the bundled CLI`);
    } else {
      failed++;
      console.log(`✗ ${name}: the ${skill.name} skill, exit code ${code}, CLI output ${found ? "found" : "not found"}`);
      console.log(output.split("\n").slice(-25).join("\n"));
    }
  }
}

if (keep) console.log(`Temporary folders kept:\n${temps.join("\n")}`);
else for (const dir of temps) rmSync(dir, { recursive: true, force: true });
process.exitCode = failed > 0 ? 1 : 0;
