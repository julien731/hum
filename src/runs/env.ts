import { localProjectEnv, type ProjectEnv } from "../project/project.js";
import type { Variables } from "./session.js";
import { localWorkspace, type Workspace } from "./workspace.js";

/** What an item's commands need from the machine, on top of what opening the project does. Tests pass their own. */
export interface RunEnv extends ProjectEnv {
  now(): Date;
  /** The process's environment, where each agent tool leaves its session ID. */
  variables(): Variables;
  workspace(): Workspace;
}

export function localRunEnv(): RunEnv {
  const project = localProjectEnv();
  const workspace = localWorkspace(project.cwd);
  return { ...project, now: () => new Date(), variables: () => process.env, workspace: () => workspace };
}
