// Repositories with a made-up history. Git imports each one whole, in a single process: starting one
// for every commit makes the tests slow enough to time out on a busy machine.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

const scratch: string[] = [];
afterAll(() => {
  for (const folder of scratch) rmSync(folder, { recursive: true, force: true });
});

export function emptyFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "hum-history-"));
  scratch.push(folder);
  return folder;
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** Files by path, with their text. One given as undefined is deleted. */
type Files = Record<string, string | undefined>;

export interface Work {
  commit(files: Files, moves?: Record<string, string>): void;
}

export interface Building extends Work {
  /** Does `work` on a branch of its own, then merges it with a merge commit. */
  merge(work: (branch: Work) => void): void;
}

/** A checkout of `main` with the history `build` makes. Answers its folder. */
export function repository(build: (repo: Building) => void = () => {}): string {
  const cwd = emptyFolder();
  git(cwd, "init", "--quiet", "--initial-branch", "main");
  const stream: string[] = [];
  let marks = 0;
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  const changes = (files: Files) =>
    Object.entries(files).map(([path, text]) =>
      text === undefined ? `D ${path}\n` : `M 100644 inline ${path}\n${data(text)}`,
    );
  /** Writes a commit on top of `parents`, and answers its mark. */
  const write = (parents: number[], files: Files, moves: Record<string, string> = {}) => {
    const mark = ++marks;
    const [first, ...others] = parents;
    stream.push(
      `commit refs/heads/main\nmark :${mark}\n`,
      `committer Hum's tests <history@hum.invalid> ${1_790_000_000 + mark} +0000\n`,
      data("A change"),
      ...(first === undefined ? [] : [`from :${first}\n`]),
      ...others.map((other) => `merge :${other}\n`),
      ...Object.entries(moves).map(([from, to]) => `R ${from} ${to}\n`),
      ...changes(files),
    );
    return mark;
  };
  let tip: number[] = [];
  build({
    commit(files, moves) {
      tip = [write(tip, files, moves)];
    },
    merge(work) {
      let branch = tip;
      const brought: Files = {};
      work({
        commit(files, moves) {
          branch = [write(branch, files, moves)];
          Object.assign(brought, files);
        },
      });
      tip = [write([...tip, ...branch], brought)];
    },
  });
  if (tip.length > 0) {
    execFileSync("git", ["fast-import", "--quiet", "--force"], { cwd, input: stream.join("") });
    git(cwd, "reset", "--quiet", "--hard", "main");
  }
  return cwd;
}

/** `count` lines that differ from one another and from those of another `name`. */
export const lines = (name: string, count: number) =>
  Array.from({ length: count }, (_, n) => `${name} ${n}\n`).join("");

/**
 * A recipe site after eleven pieces of work, each a commit made straight on the branch. After the
 * first, every one of them registers a route, rewrites the version, and touches a lockfile and a
 * generated file.
 */
export function recipeSite(): string {
  const at = (n: number) => ({
    "src/routes.ts": lines("route", n + 1),
    "src/version.ts": `export const version = ${n};\n`,
    "package-lock.json": lines(`lock ${n}`, 5),
    "src/api/client.generated.ts": lines(`client ${n}`, 5),
    [`src/pages/page-${n}.ts`]: lines(`page ${n}`, 3),
  });
  return repository((repo) => {
    repo.commit({ ...at(0), "src/once.ts": "export const once = 1;\n" });
    for (let n = 1; n <= 10; n++) {
      repo.commit({ ...at(n), ...(n === 4 ? { "src/once.ts": "export const once = 2;\n" } : {}) });
    }
  });
}
