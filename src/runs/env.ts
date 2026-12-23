import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { localProjectEnv, type ProjectEnv } from "../project/project.js";
import type { Variables } from "./session.js";
import { localWorkspace, type Workspace } from "./workspace.js";

/** What an item's commands need from the machine, on top of what opening the project does. Tests pass their own. */
export interface RunEnv extends ProjectEnv {
  now(): Date;
  /** The process's environment, where each agent tool leaves its session ID. */
  variables(): Variables;
  workspace(): Workspace;
  /** Lets time pass, while waiting for something outside Hum. */
  wait(ms: number): Promise<void>;
  /** A file a command was pointed at, as text. `-` is the command's standard input. Throws when it can't be read. */
  read(file: string): string;
}

export function localRunEnv(): RunEnv {
  const project = localProjectEnv();
  const workspace = localWorkspace(project.cwd);
  return {
    ...project,
    now: () => new Date(),
    variables: () => process.env,
    workspace: () => workspace,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    read: (file) => readFileSync(file === "-" ? 0 : resolve(project.cwd(), file), "utf8"),
  };
}
