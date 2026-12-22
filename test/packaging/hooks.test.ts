// The hooks as they ship: the file Claude Code and Codex CLI read, and the built CLI answering it in
// a real checkout.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pluginRoot, repoRoot } from "../helpers.js";

const script = join(pluginRoot, "scripts/hum.js");
const folders: string[] = [];

beforeAll(() => {
  if (!existsSync(script)) execFileSync("node", ["tools/build.mjs"], { cwd: repoRoot, stdio: "ignore" });
}, 60_000);
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

describe("plugin/hooks/hooks.json", () => {
  const declared = JSON.parse(readFileSync(join(pluginRoot, "hooks/hooks.json"), "utf8"));
  const COMMAND = `node "\${CLAUDE_PLUGIN_ROOT}/scripts/hum.js" hook`;

  it("declares the three hooks, and nothing else", () => {
    expect(Object.keys(declared)).toEqual(["hooks"]);
    expect(Object.keys(declared.hooks).sort()).toEqual(["PreToolUse", "SessionStart", "UserPromptSubmit"]);
  });

  it.each(["SessionStart", "UserPromptSubmit", "PreToolUse"])(
    "runs `hum hook` on %s, from the plugin's own folder",
    (event) => {
      expect(declared.hooks[event]).toHaveLength(1);
      expect(declared.hooks[event][0].hooks).toEqual([{ type: "command", command: COMMAND, timeout: 10 }]);
    },
  );

  it("is asked about every tool call, since a limit stops them all", () => {
    expect(declared.hooks.PreToolUse[0].matcher).toBe("*");
  });

  it("is found by its default place: a manifest entry would replace the shared manifest for Codex CLI", () => {
    const manifest = JSON.parse(readFileSync(join(pluginRoot, ".claude-plugin/plugin.json"), "utf8"));
    expect(manifest).not.toHaveProperty("hooks");
    expect(existsSync(join(pluginRoot, ".codex-plugin"))).toBe(false);
  });
});

describe("the built CLI as a hook", () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
    });

  /** A checkout of a project that uses Hum, on SL-2's branch, with the copy of its run in the cache. */
  function checkout(item: object): string {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "hum-hooked-")));
    folders.push(folder);
    git(folder, "init", "--quiet", "--initial-branch", "hum/SL-2");
    mkdirSync(join(folder, "hum"));
    mkdirSync(join(folder, ".git/hum/items"), { recursive: true });
    writeFileSync(
      join(folder, ".git/hum/items/SL-2.json"),
      JSON.stringify({
        run: "SL-2-20261201T094100Z",
        limits: { localFixRounds: 2, ciFixRounds: 2, reviewCycles: 3, hours: 100_000 },
        item: { item: "SL-2", startedAt: "2026-12-01T09:41:00Z", ...item },
      }),
    );
    return folder;
  }

  function hook(folder: string, event: object, env: Record<string, string> = {}) {
    const ran = spawnSync("node", [script, "hook"], {
      cwd: folder,
      input: JSON.stringify({ session_id: "s-1", cwd: folder, ...event }),
      encoding: "utf8",
      env: { ...process.env, ...env },
    });
    expect(ran.status).toBe(0);
    expect(ran.stderr).toBe("");
    return ran.stdout === "" ? undefined : JSON.parse(ran.stdout);
  }

  const atLimit = {
    outcome: "blocked",
    blockedReason: "It reached its limit of 3 review cycles.",
    reviewCycles: 3,
    blocks: [
      { from: "2026-12-01T10:00:00Z", reason: "It reached its limit of 3 review cycles.", limit: "review-cycles" },
    ],
  };

  it("shows the budget line of the item the checkout's branch is for, and marks the session", () => {
    const folder = checkout({ localFixRounds: 1 });

    const answer = hook(folder, { hook_event_name: "SessionStart", model: "gpt-5.5" }, { PLUGIN_ROOT: pluginRoot });

    expect(answer.hookSpecificOutput.hookEventName).toBe("SessionStart");
    expect(answer.hookSpecificOutput.additionalContext).toMatch(
      /^Budget for SL-2: time .* \| local fix rounds 1 of 2 \(1 left\) \| CI fix rounds 0 of 2 \(2 left\) \| review cycles 0 of 3 \(3 left\) \| spending not measured$/,
    );
    expect(JSON.parse(readFileSync(join(folder, ".git/hum/sessions/s-1.json"), "utf8"))).toEqual({
      tool: "codex",
      model: "gpt-5.5",
    });
  });

  it("refuses a tool call at a limit, except a call to itself", () => {
    const folder = checkout(atLimit);
    const call = (command: string) => ({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } });

    expect(hook(folder, call("npm test")).hookSpecificOutput).toMatchObject({
      permissionDecision: "deny",
      permissionDecisionReason: expect.stringContaining("SL-2 reached its limit of 3 review cycles"),
    });
    expect(hook(folder, call(`node "${script}" budget && npm test`))?.hookSpecificOutput.permissionDecision).toBe(
      "deny",
    );
    expect(hook(folder, call(`node "${script}" budget`))).toBeUndefined();
    expect(hook(folder, call("hum item start SL-2"))).toBeUndefined();
  });

  it("says nothing on another branch, and nothing outside a repository", () => {
    const folder = checkout(atLimit);
    git(folder, "checkout", "--quiet", "--orphan", "main");
    expect(hook(folder, { hook_event_name: "SessionStart" })).toBeUndefined();
    expect(
      hook(folder, { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "npm test" } }),
    ).toBeUndefined();

    const outside = realpathSync(mkdtempSync(join(tmpdir(), "hum-outside-")));
    folders.push(outside);
    expect(hook(outside, { hook_event_name: "SessionStart" })).toBeUndefined();
  });

  it("says nothing when it is run with no event", () => {
    const ran = spawnSync("node", [script, "hook"], { input: "", encoding: "utf8" });
    expect(ran).toMatchObject({ status: 0, stdout: "", stderr: "" });
  });
});
