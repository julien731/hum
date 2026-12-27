import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Launcher } from "../agents/launcher.js";
import { localLauncher } from "../agents/local.js";
import { type HeadlessSkill, readSkill } from "../agents/skills.js";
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
  /** What runs an agent tool with nobody in the session. */
  launcher(): Launcher;
  /** The text of the skill a headless run follows. */
  skill(name: HeadlessSkill): string;
}

export function localRunEnv(): RunEnv {
  const project = localProjectEnv();
  const workspace = localWorkspace(project.cwd);
  const launcher = localLauncher();
  return {
    ...project,
    now: () => new Date(),
    variables: () => process.env,
    workspace: () => workspace,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    read: (file) => readFileSync(file === "-" ? 0 : resolve(project.cwd(), file), "utf8"),
    launcher: () => launcher,
    skill: (name) => readSkill(name),
  };
}
