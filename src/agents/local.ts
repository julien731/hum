// The launcher that starts the agent tools on this machine (M2/TD-11).

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentTool } from "../model/roles.js";
import { commandLine, TOOL_COMMANDS } from "./commands.js";
import type { Launched, Launcher, LaunchRequest } from "./launcher.js";
import { parseRun, reportedSoFar } from "./parse.js";

/**
 * Where each tool leaves its session ID. A tool started from inside another tool's session inherits
 * them, and a `hum` command it ran would take its session for the outer one's.
 */
export const SESSION_VARIABLES = ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "OPENCODE_SESSION_ID"];

export interface LocalLauncherOptions {
  /** A tool's command, with any arguments that come first, in place of the one on the PATH. */
  commands?: Partial<Record<AgentTool, readonly string[]>>;
  /** The environment the tools start from, in place of this process's. */
  env?: NodeJS.ProcessEnv;
  /** How long a tool that was told to stop may take before it is killed. */
  graceMs?: number;
}

const INTERRUPTS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** How often what a stopped tool left running is looked at. */
const LEFT_POLL_MS = 50;

/** A timer set for longer fires at once. */
const LONGEST_TIMER_MS = 2_147_483_647;

/** Signals a tool started in a group of its own, and everything it started. */
function signalTree(child: ChildProcess | undefined, signal: "SIGTERM" | "SIGKILL"): void {
  if (child?.pid === undefined) return;
  try {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } else {
      process.kill(-child.pid, signal);
    }
  } catch {
    // It has ended by itself.
  }
}

/** Whether anything of the tool's group still runs. Windows has no group to ask. */
function treeRuns(child: ChildProcess | undefined): boolean {
  if (child?.pid === undefined || process.platform === "win32") return false;
  try {
    process.kill(-child.pid, 0);
    return true;
  } catch {
    return false;
  }
}

function read(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** A command run the way an agent tool is: in a process group of its own, stopped at a time limit. */
export interface ToolProcess {
  command: string;
  args: readonly string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
  /** Past this the command is stopped, with everything it started. */
  timeoutMs: number;
  /** How long a command that was told to stop, and what it started, may take before they are killed. */
  graceMs: number;
  /** Aborting it stops the command as the time limit does. */
  stop?: AbortSignal;
}

export interface Ended {
  /** Null for a command that was stopped, or that never started. */
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Stopped because `stop` was aborted. */
  stopped: boolean;
  /** Why the command couldn't be started. */
  unstarted?: string;
  durationMs: number;
}

/** Throws only when there is nowhere to keep the command's output. */
export function runToEnd(started: ToolProcess): Promise<Ended> {
  const { command, args, env, cwd, graceMs } = started;
  // Files, not pipes: a tool prints an event for everything it does, and a full pipe would stop it.
  const folder = mkdtempSync(join(tmpdir(), "hum-agent-"));
  const paths = { out: join(folder, "stdout"), err: join(folder, "stderr") };
  const fds = [openSync(paths.out, "w"), openSync(paths.err, "w")] as const;
  const since = Date.now();
  return new Promise((resolve) => {
    let child: ChildProcess | undefined;
    let timedOut = false;
    let stopped = false;
    let settled = false;
    let told = false;
    let over = false;
    let ended: { code: number | null } | undefined;
    let limit: NodeJS.Timeout | undefined;
    let kill: NodeJS.Timeout | undefined;
    let left: NodeJS.Timeout | undefined;
    let interrupt: NodeJS.Signals | undefined;
    let passedOn = false;
    /** Once the tool is gone, the interrupt reaches Hum itself. */
    const passOn = () => {
      if (interrupt === undefined || passedOn) return;
      passedOn = true;
      clearTimeout(kill);
      signalTree(child, "SIGKILL");
      release();
      process.kill(process.pid, interrupt);
    };
    // The tool is told to stop before it is killed, and what it started gets the same grace after the
    // tool has ended: a `hum` it was running has a tool of its own to stop, in a further group.
    const tell = () => {
      told = true;
      clearTimeout(limit);
      signalTree(child, "SIGTERM");
      kill = setTimeout(() => {
        over = true;
        signalTree(child, "SIGKILL");
        if (ended !== undefined) finish(ended.code);
        passOn();
      }, graceMs);
    };
    // A group of its own no longer hears the terminal's Ctrl-C, so Hum passes it on.
    const interrupted = (signal: NodeJS.Signals) => {
      if (interrupt !== undefined) return;
      interrupt = signal;
      if (!told) tell();
    };
    const release = () => {
      for (const signal of INTERRUPTS) process.off(signal, interrupted);
    };
    const asked = () => {
      if (told) return;
      stopped = true;
      tell();
    };
    const answer = (code: number | null, unstarted: string | undefined): Ended => ({
      code,
      stdout: read(paths.out),
      stderr: read(paths.err),
      timedOut,
      stopped,
      ...(unstarted === undefined ? {} : { unstarted }),
      durationMs: Date.now() - since,
    });
    const finish = (code: number | null, unstarted?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      clearTimeout(kill);
      clearInterval(left);
      release();
      started.stop?.removeEventListener("abort", asked);
      // Where nothing says what a stopped tool left running, it is killed without being asked.
      if (told) signalTree(child, "SIGKILL");
      try {
        resolve(answer(code, unstarted));
      } finally {
        for (const fd of fds) closeSync(fd);
        rmSync(folder, { recursive: true, force: true });
      }
      passOn();
    };
    const closed = (code: number | null) => {
      if (!told || over || !treeRuns(child)) {
        finish(code);
        return;
      }
      ended = { code };
      left = setInterval(() => {
        if (!treeRuns(child)) finish(code);
      }, LEFT_POLL_MS);
    };
    const cantStart = (error: unknown) => `\`${command}\` couldn't be started: ${(error as Error).message}`;
    try {
      child = spawn(command, [...args], {
        cwd,
        env,
        stdio: ["ignore", fds[0], fds[1]],
        // Its own process group, so that stopping it stops what it started too.
        detached: process.platform !== "win32",
        windowsHide: true,
      });
    } catch (error) {
      finish(null, cantStart(error));
      return;
    }
    for (const signal of INTERRUPTS) process.on(signal, interrupted);
    limit = setTimeout(
      () => {
        timedOut = true;
        tell();
      },
      Math.min(LONGEST_TIMER_MS, Math.max(1, Math.floor(started.timeoutMs))),
    );
    if (started.stop?.aborted) asked();
    else started.stop?.addEventListener("abort", asked, { once: true });
    child.on("error", (error) => finish(null, cantStart(error)));
    child.on("close", closed);
  });
}

async function launch(tool: AgentTool, started: ToolProcess): Promise<Launched> {
  const { code, stdout, stderr, timedOut, unstarted, durationMs } = await runToEnd(started);
  if (timedOut) return { outcome: "timed-out", durationMs, ...reportedSoFar(tool, stdout) };
  if (unstarted !== undefined) return { outcome: "failed", error: unstarted, durationMs };
  return { ...parseRun(tool, code, stdout, stderr), durationMs };
}

export function localLauncher(options: LocalLauncherOptions = {}): Launcher {
  const environment = (): NodeJS.ProcessEnv => {
    const env = { ...(options.env ?? process.env) };
    for (const name of SESSION_VARIABLES) delete env[name];
    return env;
  };
  const commandOf = (tool: AgentTool) => {
    const [command = TOOL_COMMANDS[tool], ...first] = options.commands?.[tool] ?? [];
    return { command, first };
  };
  return {
    installed(tool) {
      const { command, first } = commandOf(tool);
      const asked = spawnSync(command, [...first, "--version"], {
        stdio: "ignore",
        env: environment(),
        timeout: 10_000,
        windowsHide: true,
      });
      return asked.status === 0;
    },
    async run(request: LaunchRequest) {
      const line = commandLine(request);
      const { command, first } = commandOf(request.tool);
      try {
        return await launch(request.tool, {
          command,
          args: [...first, ...line.args],
          env: { ...environment(), ...line.env },
          cwd: request.cwd,
          timeoutMs: request.timeoutMs,
          graceMs: options.graceMs ?? 5000,
        });
      } catch (error) {
        // Nowhere to keep the tool's output, such as a temporary folder that can't be written.
        return {
          outcome: "failed",
          error: `\`${command}\` wasn't started: ${(error as Error).message}`,
          durationMs: 0,
        };
      }
    },
  };
}
