// The project `npm run test:tools` hands to real agent tools (M2/TD-16). It has to be a valid Hum
// project with one item ready to build, pass its own checks before anyone touches it, and follow the
// rules Hum will hold the agent to, since agents copy what they find.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkComments } from "../../src/checks/comments.js";
import { pathMatcher } from "../../src/checks/glob.js";
import { parseConfig } from "../../src/formats/config.js";
import { parsePlan } from "../../src/formats/plan.js";
import { validatePath } from "../../src/formats/project.js";
import { comparisonOf } from "../checks/compare.js";
import { repoRoot } from "../helpers.js";

const root = join(repoRoot, "test/fixtures/trial-project");
const read = (file: string) => readFileSync(join(root, file), "utf8");

function files(folder = ""): string[] {
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
    return entry.isDirectory() ? files(path) : [path];
  });
}

describe("the trial project", () => {
  const config = parseConfig(read("hum/config.yaml"), "hum/config.yaml").value;
  const plan = parsePlan(read("hum/specs/pantry-totals/plan.md"), "hum/specs/pantry-totals/plan.md", "pantry-totals");

  it("is a valid Hum project", () => {
    const { files: validated, diagnostics } = validatePath("hum", root);

    expect(diagnostics).toEqual([]);
    expect(validated).toHaveLength(3);
  });

  it("has one build item, approved and ready, that depends on nothing", () => {
    expect(plan.value?.status).toBe("approved");
    expect(plan.value?.items).toMatchObject([{ id: "PT-1", type: "build", dependsOn: [] }]);
    expect(plan.value?.items[0]?.criteria.length).toBeGreaterThan(1);
  });

  it("sets checks that pass as it stands, with nothing to install", () => {
    expect(JSON.parse(read("package.json"))).not.toHaveProperty("dependencies");
    expect(JSON.parse(read("package.json"))).not.toHaveProperty("devDependencies");
    expect(config?.checks.commands).toEqual([{ name: "Tests", run: "npm test" }]);
    for (const { run } of config?.checks.commands ?? []) {
      expect(() => execFileSync(run, { cwd: root, shell: true, stdio: "pipe" })).not.toThrow();
    }
  });

  it("says where its tests are, and has some", () => {
    const isTest = pathMatcher(config?.checks.tests ?? []);

    expect(files().filter(isTest)).toEqual(["test/units.js"]);
  });

  it("names a made-up repository, which the trial replaces", () => {
    expect(config?.controlRoom?.repository).toBe("example-org/pantry");
  });

  it("follows the comment rule its builders are held to", () => {
    const sources = Object.fromEntries(
      files()
        .filter((file) => !file.startsWith("hum/"))
        .map((file) => [file, read(file)]),
    );
    const ids = plan.value?.items.map((item) => item.id) ?? [];

    expect(checkComments(comparisonOf({}, sources), ids)).toEqual([]);
  });
});
