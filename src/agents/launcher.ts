// Runs a prompt in an agent tool with nobody in the session (M2/TD-11). The review and the QA pass
// go through here, so that neither knows how a tool is started or what it prints.

import type { AgentTool } from "../model/roles.js";

export interface LaunchRequest {
  tool: AgentTool;
  /** As the tool names it: `provider/model` for OpenCode. */
  model: string;
  /** The folder the agent works in. */
  cwd: string;
  prompt: string;
  /** False leaves the agent able to read and search, and to change nothing. */
  write: boolean;
  /** The launcher stops the tool past this: no tool has a time limit of its own. */
  timeoutMs: number;
}

/** As the tool reported them. */
export interface Tokens {
  input: number;
  output: number;
  reasoning?: number;
  cacheRead?: number;
  cacheWrite?: number;
}

/** What is known of a run however it ended. A run that was stopped mostly reports nothing. */
export interface Measured {
  /** Kept by the launcher itself. */
  durationMs: number;
  tokens?: Tokens;
  /** In dollars. Left out when the tool reported none: not measured, which isn't zero. */
  costUsd?: number;
}

export type Launched =
  | ({ outcome: "completed" /** The agent's last answer. */; text: string } & Measured)
  | ({ outcome: "failed" /** What the tool said went wrong. */; error: string } & Measured)
  | ({ outcome: "timed-out" } & Measured);

export interface Launcher {
  /** Whether the tool's command is on this machine. */
  installed(tool: AgentTool): boolean;
  /** Never throws: a tool that can't be started is a run that failed. */
  run(request: LaunchRequest): Promise<Launched>;
}
