// A command that opened a control room without openProject would skip the settings check.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../helpers.js";

function imports(source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) found.push(match[1] ?? "");
  return found;
}

/** Modules that open a control room or a code host: the adapters, the GitHub client and the token. */
const OPENS = /(^|\/)(control-room\/(github|memory)\/|code-host\/(github|memory)\.js$)/;
/** Modules that work with an open control room. */
const USES = /(^|\/)(control-room|trust)\//;
const OPEN_PROJECT = /(^|\/)project\/project\.js$/;

function problems(source: string): string[] {
  const found = imports(source);
  const opens = found.filter((name) => OPENS.test(name));
  const result = opens.map(
    (name) => `opens ${name.includes("code-host/") ? "a code host" : "a control room"} itself, through ${name}`,
  );
  if (found.some((name) => USES.test(name)) && !found.some((name) => OPEN_PROJECT.test(name))) {
    result.push("uses a control room without opening the project with openProject");
  }
  return result;
}

function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return sources(path);
    return entry.name.endsWith(".ts") ? [path] : [];
  });
}

describe("commands open a control room only through openProject", () => {
  it("catches a command that opens one directly", () => {
    const source = readFileSync(join(repoRoot, "test/project/fixtures/opens-directly.ts"), "utf8");
    expect(problems(source)).toEqual([
      "opens a control room itself, through ../../../src/control-room/github/octokit.js",
      "opens a control room itself, through ../../../src/control-room/github/room.js",
      "opens a control room itself, through ../../../src/control-room/github/token.js",
      "uses a control room without opening the project with openProject",
    ]);
  });

  it("catches a command that opens a code host directly", () => {
    expect(problems('import { GitHubCodeHost } from "../code-host/github.js";')).toEqual([
      "opens a code host itself, through ../code-host/github.js",
    ]);
  });

  it("finds none under src/cli/", () => {
    const found = sources(join(repoRoot, "src/cli")).flatMap((path) =>
      problems(readFileSync(path, "utf8")).map((problem) => `${relative(repoRoot, path)} ${problem}`),
    );
    expect(found).toEqual([]);
  });

  it("finds a command that reads the control room, so the check above checks something", () => {
    const sync = readFileSync(join(repoRoot, "src/cli/sync.ts"), "utf8");
    expect(imports(sync).some((name) => USES.test(name))).toBe(true);
    expect(imports(sync).some((name) => OPEN_PROJECT.test(name))).toBe(true);
  });
});
