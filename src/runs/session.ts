// A command an agent runs learns its tool and its session from the environment, and nothing about the
// model. Each tool tells a hook the model, so the hook leaves it where the command finds it (M2/TD-10).

import type { AgentTool } from "../model/roles.js";

export interface Session {
  tool: AgentTool;
  /** The same ID the tool gives its hooks. */
  id: string;
}

export type Variables = Readonly<Record<string, string | undefined>>;

/** The agent session a command runs in. Undefined in a person's own terminal. */
export function sessionOf(variables: Variables): Session | undefined {
  const claude = variables.CLAUDE_CODE_SESSION_ID;
  if (variables.CLAUDECODE && claude) return { tool: "claude-code", id: claude };
  const codex = variables.CODEX_THREAD_ID;
  if (codex) return { tool: "codex", id: codex };
  const opencode = variables.OPENCODE_SESSION_ID;
  if (opencode) return { tool: "opencode", id: opencode };
  return undefined;
}

const TURN_ON: Record<AgentTool, string> = {
  "claude-code": "Check that the Hum plugin is enabled (`/plugin`) and that hooks aren't turned off in your settings.",
  codex:
    "Codex CLI only runs a plugin's hooks once you have trusted them: run `/hooks` in an interactive session and trust Hum's. It asks again after an update that changes them.",
  opencode: "Check that Hum is listed under `plugins` in your opencode.json, then start a new session.",
};

/** What a `hum item` command says in a session whose hooks left no mark. */
export function hooksWarning(tool: AgentTool): string {
  return [
    "Hum's hooks aren't running in this session, so the budget isn't shown between commands and the model can't be recorded.",
    TURN_ON[tool],
    "The limits hold without them: every `hum item` command checks them.",
  ].join(" ");
}
