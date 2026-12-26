// `hum hook`: what the hooks of all three agent tools run (M2/TD-10). It reads an event on standard
// input and prints its answer. It never opens the project or the network, and never fails a session:
// whatever goes wrong, it says nothing.

import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { AgentTool } from "../model/roles.js";
import { itemOfBranch, pruneMarks, readCachedItem, writeMark } from "../runs/cache.js";
import { hookAnswer, readHookEvent } from "../runs/hook.js";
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

export function makeHookCommand(env: HookEnv): Command {
  return {
    name: "hook",
    summary: "Answer an agent tool's hook: the budget line, and a refusal once a limit is reached",
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: scores above the limit of 15
    async run(args, io) {
      try {
        const event = readHookEvent(await env.input());
        if (!event) return 0;
        const cwd = event.cwd ?? env.cwd();
        const dir = env.gitDir(cwd);
        if (dir === undefined) return 0;
        const cache = join(dir, "hum");
        // Only in a project that uses Hum: the plugin's hooks run in every session of the tool.
        if (event.session_id !== undefined && (existsSync(join(cwd, "hum")) || existsSync(cache))) {
          try {
            writeMark(cache, event.session_id, { tool: toolOf(args, env.variables()), model: event.model });
            if (event.hook_event_name === "SessionStart") pruneMarks(cache, env.now());
          } catch {
            // A git folder that can't be written still gets its answer.
          }
        }
        const id = itemOfBranch(branchIn(dir));
        const cached = id === undefined ? undefined : readCachedItem(cache, id);
        const answer = hookAnswer(event, { now: env.now(), cached, script: env.script(), cwd });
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
