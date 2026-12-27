// A launcher that starts nothing: each run gets the answer it was given beforehand. CI never calls
// a model (M2/TD-16).

import { AGENT_TOOLS, type AgentTool } from "../model/roles.js";
import type { Launched, Launcher, LaunchRequest } from "./launcher.js";

/** A whole result, or only the text of a run that completed. A function reads the request first. */
export type Answer = string | Launched | ((request: LaunchRequest) => string | Launched | Promise<string | Launched>);

export class MemoryLauncher implements Launcher {
  /** Every run asked for, in order. */
  readonly requests: LaunchRequest[] = [];
  /** The tools this machine has. */
  tools: AgentTool[] = [...AGENT_TOOLS];
  private readonly answers: Answer[] = [];

  /** Queues the answers of the next runs, in order. */
  answer(...answers: Answer[]): this {
    this.answers.push(...answers);
    return this;
  }

  installed(tool: AgentTool): boolean {
    return this.tools.includes(tool);
  }

  async run(request: LaunchRequest): Promise<Launched> {
    this.requests.push(request);
    const next = this.answers.shift();
    if (next === undefined) {
      return { outcome: "failed", error: "No answer was prepared for this run.", durationMs: 0 };
    }
    const answer = typeof next === "function" ? await next(request) : next;
    return typeof answer === "string" ? { outcome: "completed", text: answer, durationMs: 60_000 } : answer;
  }
}
