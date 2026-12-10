// Checks across files: a plan against the spec next to it, and a spec against its folder.

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { validatePath } from "../../src/formats/project.js";
import { repoRoot } from "../helpers.js";

let dir: string;
const feature = "hum/specs/shopping-list";
const edit = (file: string, from: string, to: string) => {
  const path = join(dir, feature, file);
  writeFileSync(path, readFileSync(path, "utf8").replace(from, to));
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hum-validate-"));
  cpSync(join(repoRoot, "test/fixtures/valid/hum"), join(dir, "hum"), { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("validatePath", () => {
  it("finds every known file in a folder, and no problems in the valid fixture", () => {
    expect(validatePath("hum", dir)).toEqual({
      files: ["hum/config.yaml", `${feature}/plan.md`, `${feature}/spec.md`],
      diagnostics: [],
    });
  });

  it("accepts an absolute path", () => {
    expect(validatePath(join(dir, "hum"), dir).diagnostics).toEqual([]);
  });

  it("checks a plan named on its own against the spec next to it", () => {
    edit("spec.md", "key: SL", "key: LIST");
    const { files, diagnostics } = validatePath(`${feature}/plan.md`, dir);
    expect(files).toEqual([`${feature}/plan.md`]);
    expect(diagnostics.map((d) => [d.line, d.message])).toEqual([
      [20, "SL-1 should start with the spec's key, LIST- (for example LIST-1)"],
      [41, "SL-2 should start with the spec's key, LIST- (for example LIST-1)"],
      [62, "SL-3 should start with the spec's key, LIST- (for example LIST-1)"],
    ]);
  });

  it("refuses an approved plan whose spec is a draft", () => {
    edit("spec.md", "status: approved", "status: draft");
    expect(validatePath("hum", dir).diagnostics).toEqual([
      { file: `${feature}/plan.md`, line: 3, message: "The plan is approved but its spec is still a draft" },
    ]);
  });

  it("refuses a plan for another spec, and a spec outside its folder", () => {
    edit("plan.md", "spec: shopping-list", "spec: pantry");
    edit("spec.md", "id: shopping-list", "id: shopping");
    expect(validatePath("hum", dir).diagnostics.map((d) => d.message)).toEqual([
      'The plan says spec "pantry", but the spec next to it is "shopping"',
      'The spec\'s id "shopping" doesn\'t match its folder "shopping-list"',
    ]);
  });

  it("refuses a plan without a spec", () => {
    rmSync(join(dir, feature, "spec.md"));
    expect(validatePath("hum", dir).diagnostics.map((d) => d.message)).toEqual([
      'The plan is for spec "shopping-list", but there is no spec.md next to it',
    ]);
  });

  it("refuses a file it doesn't know", () => {
    writeFileSync(join(dir, "notes.md"), "# Notes\n");
    expect(validatePath("notes.md", dir).diagnostics).toEqual([
      { file: "notes.md", line: 1, message: "Hum doesn't know this file: it validates spec.md, plan.md, config.yaml" },
    ]);
  });
});
