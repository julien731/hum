// Starts a session with nobody in it, in each agent tool's headless mode, on a model the caller
// names, with what building an item takes: editing files, committing, and reaching the network.
//
// Nothing in your own tool configuration is changed, as for `npm run test:tools`:
//   - Claude Code loads the plugin with --plugin-dir.
//   - Codex CLI gets a temporary CODEX_HOME that links to your login and holds a local marketplace.
//   - OpenCode gets an opencode.json in the project's folder that points at the plugin.

import { cpSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// A tool started from inside another tool's session inherits that session's variables, and `hum item`
// would take the session for the outer tool's. So each tool starts without any of them.
const SESSION_VARIABLES = ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "OPENCODE_SESSION_ID"];

// How long a session that was told to stop, and what it started, may take before they are killed. A
// `hum` the session was running gives the tool it started five seconds, and has to outlive it.
const GRACE_MS = 15_000;

/** How each tool is asked for the build skill. */
const SKILL = {
  claude: (item) => `/hum:build ${item}`,
  codex: (item) => `$hum:build ${item}`,
  opencode: (item) => `Use the hum-build skill for ${item}.`,
};

const UNATTENDED =
  "Nobody is at the keyboard in this session: carry on without asking until `hum item ready` has handed the pull request to a person, or block the item.";

/**
 * `plugin` is the folder that ships, `temp(name)` makes a temporary folder, and `runToEnd` is the
 * launcher's own way to run a command (src/agents/local.ts): a session stopped at its time limit goes
 * with everything it started. The answer starts a build of `item` in `cwd` with `tool` on `model`, and
 * resolves with the session's exit `code`, its `stdout`, and `output`, which holds both outputs.
 */
export function buildSessions({ plugin, temp, runToEnd }) {
  let codexHome;

  /** The two outputs are kept apart: only the standard one is JSON. */
  async function run(command, args, { cwd = process.cwd(), env, timeoutMs }) {
    const clean = { ...env };
    for (const name of SESSION_VARIABLES) delete clean[name];
    const ended = await runToEnd({ command, args, env: clean, cwd, timeoutMs, graceMs: GRACE_MS });
    const stderr = [ended.stderr, ended.timedOut ? "[timed out]" : "", ended.unstarted ?? ""]
      .filter((part) => part !== "")
      .join("\n");
    return { code: ended.code, stdout: ended.stdout, stderr, output: `${ended.stdout}\n${stderr}` };
  }

  async function setUpCodex(env) {
    const sourceHome = env.CODEX_HOME ?? join(homedir(), ".codex");
    if (!existsSync(join(sourceHome, "auth.json"))) {
      return { failed: `no Codex login found in ${sourceHome} (run \`codex login\`)` };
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
    for (const step of [
      ["plugin", "marketplace", "add", market],
      ["plugin", "add", "hum@hum-dev"],
    ]) {
      const result = await run("codex", step, { env: { ...env, CODEX_HOME: home }, timeoutMs: 4 * 60_000 });
      if (result.code !== 0) return { failed: result.output };
    }
    return { home };
  }

  const START = {
    claude: ({ text, model, ...session }) =>
      run(
        "claude",
        [
          "-p",
          text,
          "--plugin-dir",
          plugin,
          "--model",
          model,
          "--output-format",
          "stream-json",
          "--verbose",
          "--allowedTools",
          "Bash,Edit,Write,Read,Glob,Grep",
        ],
        session,
      ),

    async codex({ text, model, ...session }) {
      codexHome ??= setUpCodex(session.env);
      const { home, failed } = await codexHome;
      if (failed !== undefined) return { code: 1, stdout: "", stderr: failed, output: failed };
      // A build commits and pushes, which Codex CLI's sandbox keeps a session from doing.
      const flags = ["-m", model, "-s", "danger-full-access", "--dangerously-bypass-hook-trust"];
      return run("codex", ["exec", "--skip-git-repo-check", "--json", ...flags, text], {
        ...session,
        env: { ...session.env, CODEX_HOME: home },
      });
    },

    opencode({ text, model, ...session }) {
      writeFileSync(join(session.cwd, "opencode.json"), JSON.stringify({ plugins: [plugin] }));
      const flags = ["--standalone", "--auto", "--archived", "--format", "json", "-m", model];
      return run("opencode", ["run", ...flags, text], session);
    },
  };

  return ({ tool, model, item, cwd, env, timeoutMs }) =>
    START[tool]({ text: `${SKILL[tool](item)}\n${UNATTENDED}`, model, cwd, env, timeoutMs });
}
