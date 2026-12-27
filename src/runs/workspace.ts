// The checkout an item is built in. An item's work lives on the branch `hum/<item ID>` (M2/TD-7).

import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { type Comparison, parseAddedLines, parseNameStatus, parsePatches } from "../checks/comparison.js";

/** What one of the project's check commands answered. */
export interface CommandResult {
  passed: boolean;
  /** What it printed, to both of its streams, in the order it printed it. */
  output: string;
  /** Set when it was stopped for taking too long. */
  timedOut: boolean;
}

export interface Workspace {
  /** The branch the checkout is on. Undefined on a detached HEAD, or outside a repository. */
  branch(): string | undefined;
  /**
   * Puts the checkout on a branch: the local one, else `origin`'s, else a new one from where the
   * checkout stands. Throws with git's own words when git refuses.
   */
  switchTo(branch: string): "already" | "switched" | "created";
  /** Where Hum's cache is: `hum/` in the checkout's git folder. Undefined outside a repository. */
  cacheDir(): string | undefined;
  /** The commit the checkout is on. Undefined outside a repository, or in one without a commit. */
  head(): string | undefined;
  /** The project's files with changes that aren't committed, new files included, from the project's root. */
  uncommitted(): string[];
  /** The files git tracks whose changes aren't committed, from the project's root. */
  modified(): string[];
  /** Whether the commit the checkout is on holds this path, given from the project's root. */
  committed(path: string): boolean;
  /**
   * The commit the checkout is on against where it left `origin`'s branch `base`, which is fetched
   * first. Throws when git knows no such branch.
   */
  compare(base: string): Comparison;
  /**
   * Runs a command of the project's in a shell, from the project's root, with nothing to read. Past
   * `timeoutMs` it is stopped, with every process it started.
   */
  run(command: string, timeoutMs: number): Promise<CommandResult>;
  /** Pushes a branch to `origin`. Throws with git's own words when git refuses. */
  push(branch: string): void;
  /**
   * Leaves a file at the project's root for an agent to read, where git neither tracks nor reports
   * it, and answers what removes it. An agent without write access reads files and runs nothing, so
   * what it needs from git is handed to it this way. Undefined when something else is at that path
   * already, which is left as it is.
   */
  lend(name: string, text: string): (() => void) | undefined;
}

const MINUTE = 60_000;
/** A diff or a file larger than this isn't read. */
const MAX_OUTPUT = 256 * 1024 * 1024;

function raw(cwd: string, args: string[], timeout = MINUTE): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    // A remote that wants a password fails instead of waiting for one nobody will type.
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    timeout,
    maxBuffer: MAX_OUTPUT,
  });
}

function git(cwd: string, args: string[]): string {
  return raw(cwd, args).trim();
}

/** Git's own words for why it refused. */
function said(error: unknown): Error {
  const stderr = (error as { stderr?: unknown }).stderr;
  return new Error(typeof stderr === "string" && stderr.trim() !== "" ? stderr.trim() : String(error));
}

function quiet(cwd: string, args: string[]): string | undefined {
  try {
    return git(cwd, args);
  } catch {
    return undefined;
  }
}

/** The checkout's own git folder, which a worktree doesn't share with the others. */
export function gitDir(cwd: string): string | undefined {
  return quiet(cwd, ["rev-parse", "--absolute-git-dir"]);
}

/** Read from the file, since a hook asks at every tool call. */
export function branchIn(dir: string): string | undefined {
  try {
    return /^ref: refs\/heads\/(.+)$/.exec(readFileSync(join(dir, "HEAD"), "utf8").trim())?.[1];
  } catch {
    return undefined;
  }
}

export function localWorkspace(cwd: () => string): Workspace {
  const dir = () => gitDir(cwd());
  const branch = () => {
    const found = dir();
    return found === undefined ? undefined : branchIn(found);
  };
  return {
    branch,
    cacheDir: () => {
      const found = dir();
      return found === undefined ? undefined : join(found, "hum");
    },
    switchTo(name) {
      if (branch() === name) return "already";
      const has = (ref: string) => quiet(cwd(), ["rev-parse", "--verify", "--quiet", ref]) !== undefined;
      try {
        if (has(`refs/heads/${name}`)) {
          git(cwd(), ["switch", name]);
          return "switched";
        }
        // Another clone may have pushed the branch. Without a network or a remote, the local copy decides.
        quiet(cwd(), ["fetch", "origin", name]);
        if (has(`refs/remotes/origin/${name}`)) {
          git(cwd(), ["switch", "--create", name, "--track", `origin/${name}`]);
          return "switched";
        }
        git(cwd(), ["switch", "--create", name]);
        return "created";
      } catch (error) {
        throw said(error);
      }
    },
    head: () => quiet(cwd(), ["rev-parse", "--verify", "--quiet", "HEAD"]),
    uncommitted: () => status(cwd(), "all"),
    modified: () => status(cwd(), "no"),
    committed: (path) => quiet(cwd(), ["cat-file", "-e", `HEAD:./${path}`]) !== undefined,
    compare(base) {
      const has = (ref: string) => quiet(cwd(), ["rev-parse", "--verify", "--quiet", ref]) !== undefined;
      // Without a network the copy the last fetch left decides.
      quiet(cwd(), ["fetch", "origin", base]);
      const ref = [`refs/remotes/origin/${base}`, `refs/heads/${base}`].find(has);
      if (ref === undefined) throw new Error(`git knows no branch ${base} to compare this one with.`);
      let from: string;
      try {
        from = git(cwd(), ["merge-base", ref, "HEAD"]);
      } catch (error) {
        throw new Error(`This branch shares no commit with ${base}.\n${said(error).message}`);
      }
      // Paths are written from the project's root, and files outside the project are left out.
      // Whatever the person's own git settings are: plain paths, the usual prefixes, no colour, no tool of theirs.
      const diff = ["-c", "core.quotePath=false", "diff", "--relative", "--find-renames", "--no-color"];
      diff.push("--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/");
      const changes = parseNameStatus(raw(cwd(), [...diff, "--name-status", "-z", from, "HEAD"]));
      const show = (commit: string, path: string) => {
        try {
          const text = raw(cwd(), ["show", `${commit}:./${path}`]);
          // A file with a NUL in it isn't text.
          return text.includes("\0") ? undefined : text;
        } catch {
          return undefined;
        }
      };
      let added: Map<string, number[]> | undefined;
      let patches: Map<string, string> | undefined;
      return {
        base: from,
        changes,
        before: (path) => show(from, path),
        after: (path) => show("HEAD", path),
        addedLines(path) {
          added ??= parseAddedLines(raw(cwd(), [...diff, "--unified=0", from, "HEAD"]));
          return added.get(path) ?? [];
        },
        patch(path) {
          patches ??= parsePatches(raw(cwd(), [...diff, from, "HEAD"]));
          return patches.get(path);
        },
      };
    },
    run(command, timeoutMs) {
      // Both streams go to one file, so that the output keeps its order and has no size to fit in memory limits.
      const folder = mkdtempSync(join(tmpdir(), "hum-check-"));
      const file = join(folder, "output");
      const fd = openSync(file, "w");
      return new Promise((resolve) => {
        const child = spawn(command, {
          cwd: cwd(),
          shell: true,
          stdio: ["ignore", fd, fd],
          // Its own process group, so that stopping it stops what it started too.
          detached: process.platform !== "win32",
          windowsHide: true,
        });
        let timedOut = false;
        let settled = false;
        // A group of its own no longer hears the terminal's Ctrl-C, so Hum passes it on.
        const interrupted = (signal: NodeJS.Signals) => {
          stopTree(child);
          release();
          process.kill(process.pid, signal);
        };
        const release = () => {
          for (const signal of INTERRUPTS) process.off(signal, interrupted);
        };
        for (const signal of INTERRUPTS) process.on(signal, interrupted);
        const timer = setTimeout(
          () => {
            timedOut = true;
            stopTree(child);
          },
          Math.min(LONGEST_TIMER_MS, Math.max(1, Math.floor(timeoutMs))),
        );
        const finish = (code: number | null, failed = "") => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          release();
          try {
            resolve({ passed: code === 0 && !timedOut, output: tail(file) + failed, timedOut });
          } finally {
            closeSync(fd);
            rmSync(folder, { recursive: true, force: true });
          }
        };
        child.on("error", (error) => finish(null, `${error.message}\n`));
        child.on("close", (code) => finish(code));
      });
    },
    push(branch) {
      try {
        raw(cwd(), ["push", "--set-upstream", "origin", `refs/heads/${branch}:refs/heads/${branch}`], 10 * MINUTE);
      } catch (error) {
        throw said(error);
      }
    },
    lend(name, text) {
      // Git's own list of files to leave alone, which no commit carries.
      const exclude = resolve(cwd(), git(cwd(), ["rev-parse", "--git-path", "info/exclude"]));
      const listed = existsSync(exclude) ? readFileSync(exclude, "utf8").split("\n") : [];
      const file = join(cwd(), name);
      const there = lstatSync(file, { throwIfNoEntry: false });
      if (there !== undefined) {
        // An interrupted run leaves its loan behind: a plain file git doesn't track, under a name
        // the list already holds. Anything else at that path is somebody's own.
        const left = there.isFile() && listed.includes(name) && git(cwd(), ["ls-files", "--", name]) === "";
        if (!left) return undefined;
        rmSync(file);
      }
      if (!listed.includes(name)) {
        mkdirSync(dirname(exclude), { recursive: true });
        appendFileSync(exclude, `${listed.at(-1) === "" || listed.length === 0 ? "" : "\n"}${name}\n`);
      }
      // Fails where a file has appeared since, a link included, and so never writes through one.
      writeFileSync(file, text, { flag: "wx" });
      return () => rmSync(file, { force: true });
    },
  };
}

/** The project's files `git status` reports, from the project's root. `untracked` is git's own option. */
function status(cwd: string, untracked: "all" | "no"): string[] {
  // Each entry is two letters, a space and a path. A file that moved is followed by where it was.
  const fields = raw(cwd, ["status", "--porcelain", "-z", `--untracked-files=${untracked}`, "--", "."]).split("\0");
  const prefix = quiet(cwd, ["rev-parse", "--show-prefix"]) ?? "";
  const paths: string[] = [];
  for (let at = 0; at < fields.length; at++) {
    const field = fields[at] ?? "";
    if (field.length < 4) continue;
    const path = field.slice(3);
    paths.push(path.startsWith(prefix) ? path.slice(prefix.length) : path);
    if (field.startsWith("R") || field.startsWith("C")) at++;
  }
  return paths;
}

const INTERRUPTS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** A timer set for longer fires at once. */
const LONGEST_TIMER_MS = 2_147_483_647;

/** Stops a command started in a group of its own, and everything it started. */
function stopTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  try {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } else {
      process.kill(-child.pid, "SIGKILL");
    }
  } catch {
    // It has ended by itself.
  }
}

/** The end of a file, whatever its size: what a failing command printed last says why it failed. */
function tail(file: string, bytes = 256 * 1024): string {
  const fd = openSync(file, "r");
  try {
    const { size } = fstatSync(fd);
    const end = Buffer.alloc(Math.min(size, bytes));
    readSync(fd, end, 0, end.length, size - end.length);
    return end.toString("utf8");
  } finally {
    closeSync(fd);
  }
}
