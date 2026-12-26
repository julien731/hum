import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeValidateCommand } from "../../src/cli/validate.js";
import { bufferIo, pluginRoot, repoRoot } from "../helpers.js";

async function validate(cwd: string, ...args: string[]) {
  const io = bufferIo();
  const code = await makeValidateCommand(() => cwd).run(args, io);
  return { code, stdout: io.stdout, stderr: io.stderr };
}

const fixtures = join(repoRoot, "test/fixtures");
let broken: string;

beforeAll(() => {
  // A project whose plan has a dependency cycle and items that don't start with the spec's key.
  broken = mkdtempSync(join(tmpdir(), "hum-cli-"));
  const feature = join(broken, "hum/specs/shopping-list");
  mkdirSync(feature, { recursive: true });
  const spec = readFileSync(join(fixtures, "valid/hum/specs/shopping-list/spec.md"), "utf8");
  writeFileSync(join(feature, "spec.md"), spec.replace("key: SL", "key: LIST"));
  copyFileSync(join(fixtures, "invalid/dependency-cycle.plan.md"), join(feature, "plan.md"));
});
afterAll(() => rmSync(broken, { recursive: true, force: true }));

const NO_PROBLEMS = /^Checked \d+ files: no problems found\.\n$/;

describe("hum validate", () => {
  it("passes Hum's own hum/ folder", async () => {
    const result = await validate(repoRoot);
    // The count grows with every feature Hum specifies for itself.
    expect(result).toEqual({ code: 0, stdout: expect.stringMatching(NO_PROBLEMS), stderr: "" });
  });

  it("passes the valid fixture, by folder or by file", async () => {
    expect((await validate(join(fixtures, "valid"))).stdout).toBe("Checked 3 files: no problems found.\n");
    const one = await validate(join(fixtures, "valid"), "hum/specs/shopping-list/plan.md");
    expect(one).toMatchObject({ code: 0, stdout: "Checked 2 files: no problems found.\n" });
    const config = await validate(join(fixtures, "valid"), "hum/config.yaml");
    expect(config).toMatchObject({ code: 0, stdout: "Checked 1 file: no problems found.\n" });
  });

  it("lists every problem with file and line, and exits 1", async () => {
    const result = await validate(broken);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe(`hum/specs/shopping-list/plan.md:7: Dependency cycle: SL-1 → SL-2 → SL-1
hum/specs/shopping-list/plan.md:7: SL-1 should start with the spec's key, LIST- (for example LIST-1)
hum/specs/shopping-list/plan.md:27: SL-2 should start with the spec's key, LIST- (for example LIST-1)

3 problems in 2 files.
`);
  });

  it("counts a single problem as one", async () => {
    const folder = mkdtempSync(join(tmpdir(), "hum-cli-one-"));
    try {
      mkdirSync(join(folder, "hum"));
      writeFileSync(join(folder, "hum/config.yaml"), "surprise: 1\n");
      const result = await validate(folder);
      expect(result.code).toBe(1);
      expect(result.stdout).toMatch(/^hum\/config\.yaml:1: .*\n\n1 problem in 1 file\.\n$/);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("exits 2 when there is nothing to check", async () => {
    const empty = mkdtempSync(join(tmpdir(), "hum-cli-empty-"));
    try {
      expect(await validate(empty)).toMatchObject({
        code: 2,
        stderr: expect.stringMatching(/^There is no hum\/ folder/),
      });
      expect(await validate(empty, "nope.md")).toMatchObject({ code: 2, stderr: "No such file or folder: nope.md\n" });
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it.each([[["a", "b"]], [["--strict"]]])("exits 2 on wrong usage %j", async (args) => {
    expect(await validate(repoRoot, ...args)).toMatchObject({ code: 2, stderr: "Usage: hum validate [path]\n" });
  });
});

describe("the built CLI", () => {
  const cli = join(pluginRoot, "scripts/hum.js");

  beforeAll(() => {
    if (!existsSync(cli)) execFileSync("node", ["tools/build.mjs"], { cwd: repoRoot, stdio: "ignore" });
  }, 60_000);

  // Catches bundling problems that the source tests can't, such as a library that needs require().
  it("validates from a plain node process", () => {
    const ok = spawnSync("node", [cli, "validate", "hum/"], { cwd: repoRoot, encoding: "utf8" });
    expect({ status: ok.status, stdout: ok.stdout, stderr: ok.stderr }).toEqual({
      status: 0,
      stdout: expect.stringMatching(NO_PROBLEMS),
      stderr: "",
    });
    const bad = spawnSync("node", [cli, "validate"], { cwd: broken, encoding: "utf8" });
    expect(bad.status).toBe(1);
  });
});
