// The checkout an item is built in. An item's work lives on the branch `hum/<item ID>` (M2/TD-7).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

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
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    // A remote that wants a password fails instead of waiting for one nobody will type.
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    timeout: 60_000,
  }).trim();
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
        const said = (error as { stderr?: unknown }).stderr;
        throw new Error(typeof said === "string" && said.trim() !== "" ? said.trim() : String(error));
      }
    },
  };
}
