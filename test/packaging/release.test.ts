// tools/release.mjs, run against throwaway git repositories shaped like this one.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { repoRoot } from "../helpers.js";

const script = join(repoRoot, "tools/release.mjs");
let dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs = [];
});

function git(cwd: string, ...args: string[]) {
  execFileSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      "-c",
      "commit.gpgSign=false",
      "-c",
      "tag.gpgSign=false",
      ...args,
    ],
    { cwd, stdio: "ignore" },
  );
}

/** A repository with plugin manifests at `version`, and optionally a `release` branch at `released`. */
function repo(version: string, released?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "hum-release-"));
  dirs.push(dir);
  const write = (v: string) => {
    mkdirSync(join(dir, "plugin/.claude-plugin"), { recursive: true });
    writeFileSync(join(dir, "plugin/package.json"), `${JSON.stringify({ name: "@julien731/hum", version: v })}\n`);
    writeFileSync(join(dir, "plugin/.claude-plugin/plugin.json"), `${JSON.stringify({ name: "hum", version: v })}\n`);
  };
  git(dir, "init", "-q", "-b", "main");
  write(version);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "main");
  if (released) {
    git(dir, "checkout", "-q", "-b", "release");
    write(released);
    git(dir, "commit", "-q", "-am", "release");
    git(dir, "update-ref", "refs/remotes/origin/release", "HEAD");
    git(dir, "checkout", "-q", "main");
  }
  return dir;
}

function run(cwd: string, ...args: string[]) {
  const result = spawnSync("node", [script, ...args], { cwd, encoding: "utf8" });
  return { code: result.status, output: result.stdout + result.stderr };
}

const versionIn = (dir: string, path: string) => JSON.parse(readFileSync(join(dir, path), "utf8")).version;

describe("release check", () => {
  it("accepts the first release", () => {
    expect(run(repo("0.0.0-dev"), "check", "0.1.0")).toMatchObject({ code: 0 });
  });

  it("accepts a version higher than the last release", () => {
    const result = run(repo("0.0.0-dev", "0.1.0"), "check", "0.2.0");
    expect(result.code).toBe(0);
    expect(result.output).toContain("0.1.0 → 0.2.0");
  });

  it("orders numeric prerelease identifiers numerically: beta.10 follows beta.9", () => {
    const result = run(repo("0.0.0-dev", "1.0.0-beta.9"), "check", "1.0.0-beta.10");
    expect(result.code).toBe(0);
    expect(result.output).toContain("1.0.0-beta.9 → 1.0.0-beta.10");
    expect(run(repo("0.0.0-dev", "1.0.0-beta.10"), "check", "1.0.0-beta.9").code).toBe(1);
  });

  it.each(["0.1.0", "0.0.9", "0.1.0-beta.1"])("refuses %s after 0.1.0", (version) => {
    const result = run(repo("0.0.0-dev", "0.1.0"), "check", version);
    expect(result.code).toBe(1);
    expect(result.output).toContain("is not higher than the last release");
  });

  it.each(["1.0", "v1.0.0", "1.0.0; rm -rf /", ""])("refuses the malformed version %j", (version) => {
    expect(run(repo("0.0.0-dev"), "check", version).code).toBe(1);
  });

  it("refuses a version whose tag already exists", () => {
    const dir = repo("0.0.0-dev");
    git(dir, "tag", "v0.3.0");
    const result = run(dir, "check", "0.3.0");
    expect(result.code).toBe(1);
    expect(result.output).toContain("tag v0.3.0 already exists");
  });
});

describe("release set", () => {
  it("writes the version into both manifests", () => {
    const dir = repo("0.0.0-dev");
    expect(run(dir, "set", "1.4.0").code).toBe(0);
    expect(versionIn(dir, "plugin/package.json")).toBe("1.4.0");
    expect(versionIn(dir, "plugin/.claude-plugin/plugin.json")).toBe("1.4.0");
  });
});

describe("release npm-tag", () => {
  it.each([
    ["1.0.0", "latest"],
    ["0.3.1", "latest"],
    ["1.0.0-beta.1", "next"],
    ["2.0.0-rc.10", "next"],
  ])("publishes %s under %s", (version, tag) => {
    const result = run(repo("0.0.0-dev"), "npm-tag", version);
    expect(result.code).toBe(0);
    expect(result.output.trim()).toBe(tag);
  });

  it("refuses a malformed version", () => {
    expect(run(repo("0.0.0-dev"), "npm-tag", "latest").code).toBe(1);
  });
});
