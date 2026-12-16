// A checkout of the fixture project on a machine whose GitHub is held in memory, for the tests of the
// commands that open a project.

import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";
import type { ProjectEnv } from "../../src/project/project.js";
import type { FakeGitHub } from "../control-room/github/fake-github.js";
import { repoRoot } from "../helpers.js";

export const fixture = join(repoRoot, "test/fixtures/valid");
export const scratch: string[] = [];
afterAll(() => {
  for (const folder of scratch) rmSync(folder, { recursive: true, force: true });
});

/** A copy of the fixture project that a test can change. */
export function project(): string {
  const folder = mkdtempSync(join(tmpdir(), "hum-cli-"));
  scratch.push(folder);
  cpSync(fixture, folder, { recursive: true });
  return folder;
}

export function rewrite(folder: string, file: string, change: (text: string) => string): void {
  const path = join(folder, file);
  writeFileSync(path, change(readFileSync(path, "utf8")));
}

/** The settings and every spec and plan of a project, as paths from its root. */
export function documents(cwd: string): string[] {
  const specs = join(cwd, "hum/specs");
  const settings = existsSync(join(cwd, "hum/config.yaml")) ? ["hum/config.yaml"] : [];
  if (!existsSync(specs)) return settings;
  return [
    ...settings,
    ...readdirSync(specs).flatMap((feature) =>
      ["spec.md", "plan.md"]
        .map((name) => `hum/specs/${feature}/${name}`)
        .filter((file) => existsSync(join(cwd, file))),
    ),
  ];
}

/** Puts files on the default branch as they are on disk, through a pull request olive merged unless told otherwise. */
export function merge(
  github: FakeGitHub,
  cwd: string,
  files = documents(cwd),
  how: { author: string; mergedBy?: string } = { author: "olive", mergedBy: "olive" },
) {
  for (const file of files) github.publish(file, readFileSync(join(cwd, file), "utf8"), how);
}

/**
 * A checkout of `github` in `cwd`, where Hum runs as `login`. `opened` lists the repositories Hum
 * asked GitHub about.
 */
export function machine(cwd: string, github: FakeGitHub, login = "olive", prefix = "") {
  const opened: string[] = [];
  const env: ProjectEnv = {
    cwd: () => cwd,
    prefix: () => prefix,
    origin: () => `https://github.com/${github.repository}.git`,
    github: async (repository) => {
      opened.push(repository);
      if (repository !== github.repository) throw new Error(`There is no repository ${repository}.`);
      return github.as(login);
    },
  };
  return { env, opened };
}
