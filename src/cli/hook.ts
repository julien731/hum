// `hum hook`: what the hooks of all three agent tools run (M2/TD-10). It reads an event on standard
// input and prints its answer. It never opens the project or the network, and never fails a session:
// whatever goes wrong, it says nothing.

import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { AgentTool } from "../model/roles.js";
import { itemOfBranch, pruneMarks, readCachedItem, writeMark } from "../runs/cache.js";
import { type HookEvent, hookAnswer, readHookEvent } from "../runs/hook.js";
import type { Variables } from "../runs/session.js";
import { branchIn, gitDir } from "../runs/workspace.js";
import type { Command } from "./io.js";

export interface HookEnv {
  /** Everything on standard input. */
  input(): Promise<string>;
  now(): Date;
  cwd(): string;
  variables(): Variables;
  /** The path of the CLI that is running. */
  script(): string;
  /** The git folder of the checkout a folder is in. Undefined outside a repository. */
  gitDir(cwd: string): string | undefined;
}

/** Codex CLI sets `PLUGIN_ROOT` for a plugin's hooks and Claude Code doesn't. OpenCode's entry file says so itself. */
function toolOf(args: readonly string[], variables: Variables): AgentTool {
  if (args.includes("--opencode")) return "opencode";
  return variables.PLUGIN_ROOT ? "codex" : "claude-code";
}

/** Leaves the session's mark in `cache`, and clears old ones when a session starts. */
function markSession(env: HookEnv, args: readonly string[], event: HookEvent, cache: string): void {
  if (event.session_id === undefined) return;
  try {
    writeMark(cache, event.session_id, { tool: toolOf(args, env.variables()), model: event.model });
    if (event.hook_event_name === "SessionStart") pruneMarks(cache, env.now());
  } catch {
    // A git folder that can't be written still gets its answer.
  }
}

function answerTo(env: HookEnv, args: readonly string[], event: HookEvent): object | undefined {
  const cwd = event.cwd ?? env.cwd();
  const dir = env.gitDir(cwd);
  if (dir === undefined) return undefined;
  const cache = join(dir, "hum");
  // Only in a project that uses Hum: the plugin's hooks run in every session of the tool.
  if (existsSync(join(cwd, "hum")) || existsSync(cache)) markSession(env, args, event, cache);
  const id = itemOfBranch(branchIn(dir));
  const cached = id === undefined ? undefined : readCachedItem(cache, id);
  return hookAnswer(event, { now: env.now(), cached, script: env.script(), cwd });
}

export function makeHookCommand(env: HookEnv): Command {
  return {
    name: "hook",
    summary: "Answer an agent tool's hook: the budget line, and a refusal once a limit is reached",
    async run(args, io) {
      try {
        const event = readHookEvent(await env.input());
        const answer = event && answerTo(env, args, event);
        if (answer) io.out(`${JSON.stringify(answer)}\n`);
      } catch {
        // A hook that fails would stop the session it runs in.
      }
      return 0;
    },
  };
}

async function standardInput(): Promise<string> {
  if (process.stdin.isTTY) return "";
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

export const hookCommand = makeHookCommand({
  input: standardInput,
  now: () => new Date(),
  cwd: () => process.cwd(),
  variables: () => process.env,
  script: () => realpathSync(process.argv[1] ?? ""),
  gitDir,
});
