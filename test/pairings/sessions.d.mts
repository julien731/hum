import type { Ended, ToolProcess } from "../../src/agents/local.js";
import type { Tool } from "../tools/trial.mjs";

export interface Session {
  /** Null for a session that was stopped, or that never started. */
  code: number | null;
  stdout: string;
  stderr: string;
  /** Both outputs. */
  output: string;
}

export function buildSessions(options: {
  plugin: string;
  temp(name: string): string;
  runToEnd(started: ToolProcess): Promise<Ended>;
}): (session: {
  tool: Tool;
  model: string;
  item: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
}) => Promise<Session>;
