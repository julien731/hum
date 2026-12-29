// How each agent tool runs a prompt with nobody in the session, as M2/TD-11 records it. Every flag
// here was tried on the tool: one that looks redundant keeps the person's own setup out of the run.

import type { AgentTool } from "../model/roles.js";
import type { LaunchRequest } from "./launcher.js";

export interface CommandLine {
  command: string;
  args: string[];
  /** Variables the tool needs on top of the environment it starts from. */
  env: Record<string, string>;
}

export const TOOL_COMMANDS: Record<AgentTool, string> = {
  "claude-code": "claude",
  codex: "codex",
  opencode: "opencode",
};

/**
 * OpenCode's own read-only agent keeps the shell, and denying the shell and the edit tool leaves a
 * tool that runs code. Only denying everything, then allowing what reads, leaves nothing that writes.
 */
const OPENCODE_READ_ONLY = {
  permissions: [
    { action: "*", resource: "*", effect: "deny" },
    { action: "read", resource: "*", effect: "allow" },
    { action: "grep", resource: "*", effect: "allow" },
    { action: "glob", resource: "*", effect: "allow" },
  ],
};

function claudeCode({ prompt, model, write }: LaunchRequest): CommandLine {
  const access = write ? ["--permission-mode", "acceptEdits", "--allowedTools", "Bash"] : ["--tools", "Read,Glob,Grep"];
  // Without --strict-mcp-config, the tools of every MCP server the person has set up go into the prompt.
  const alone = ["--permission-prompts", "none", "--setting-sources", "project,local", "--strict-mcp-config"];
  return {
    command: TOOL_COMMANDS["claude-code"],
    args: ["-p", prompt, "--model", model, "--output-format", "json", ...access, ...alone],
    env: {},
  };
}

function codex({ prompt, model, write, cwd }: LaunchRequest): CommandLine {
  // Read-only still runs commands, and blocks what they write.
  const sandbox = write ? "workspace-write" : "read-only";
  return {
    command: TOOL_COMMANDS.codex,
    args: ["exec", "--json", "-m", model, "-s", sandbox, "-C", cwd, "--ephemeral", prompt],
    env: {},
  };
}

function opencode({ prompt, model, write }: LaunchRequest): CommandLine {
  return {
    command: TOOL_COMMANDS.opencode,
    // Without --standalone, a background service outlives the run.
    args: ["run", "--standalone", "--auto", "--archived", "--format", "json", "-m", model, prompt],
    env: write ? {} : { OPENCODE_CONFIG_CONTENT: JSON.stringify(OPENCODE_READ_ONLY) },
  };
}

const LINES: Record<AgentTool, (request: LaunchRequest) => CommandLine> = {
  "claude-code": claudeCode,
  codex,
  opencode,
};

/** Claude Code and OpenCode work in the folder they are started from; Codex CLI is told it. */
export function commandLine(request: LaunchRequest): CommandLine {
  return LINES[request.tool](request);
}
