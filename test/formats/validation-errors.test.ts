// One fixture per error `hum validate` must catch (M1-2 AC-7), each checked for its message and line.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../../src/formats/config.js";
import type { Diagnostic } from "../../src/formats/diagnostics.js";
import { parsePlan } from "../../src/formats/plan.js";
import { parseSpec } from "../../src/formats/spec.js";
import { repoRoot } from "../helpers.js";

const folder = join(repoRoot, "test/fixtures/invalid");

function check(name: string): Diagnostic[] {
  const text = readFileSync(join(folder, name), "utf8");
  if (name.endsWith(".plan.md")) return parsePlan(text, name, "shopping-list").diagnostics;
  if (name.endsWith(".spec.md")) return parseSpec(text, name, "shopping-list").diagnostics;
  return parseConfig(text, name).diagnostics;
}

const cases: Array<{ fixture: string; line: number; message: string }> = [
  {
    fixture: "duplicate-item.plan.md",
    line: 25,
    message: "Duplicate work item SL-1 (first used on line 7)",
  },
  {
    fixture: "duplicate-criterion.plan.md",
    line: 20,
    message: "Duplicate acceptance criterion in SL-1: AC-1 (first used on line 19)",
  },
  {
    fixture: "duplicate-rule.spec.md",
    line: 12,
    message: "Duplicate business rule BR-1 (first used on line 11)",
  },
  { fixture: "unknown-dependency.plan.md", line: 13, message: "SL-1 depends on unknown item SL-9" },
  { fixture: "dependency-cycle.plan.md", line: 7, message: "Dependency cycle: SL-1 → SL-2 → SL-1" },
  {
    fixture: "dependency-without-reason.plan.md",
    line: 31,
    message: "SL-2's dependency on SL-1 has no reason",
  },
  { fixture: "no-acceptance-criteria.plan.md", line: 7, message: "SL-1 has no acceptance criteria" },
  {
    fixture: "empty-footprint.plan.md",
    line: 13,
    message: "SL-1 has an empty footprint: list at least one area or path",
  },
  {
    fixture: "shared-file-without-reason.plan.md",
    line: 4,
    message: 'Shared-file rule for "db/migrations/" has no reason',
  },
  {
    fixture: "unknown-type.plan.md",
    line: 11,
    message: 'SL-1 has unknown type "feature" (expected build or spike)',
  },
  {
    fixture: "malformed-heading.plan.md",
    line: 7,
    message:
      "This looks like a work item, but its heading isn't `## <ID>: <title>` (for example `## SL-1: Build a list`), so it would be skipped",
  },
  {
    fixture: "unknown-role.config.yaml",
    line: 7,
    message: "Config has an unknown key `roles.cheap`",
  },
];

describe("validation errors", () => {
  it.each(cases)("$fixture", ({ fixture, line, message }) => {
    const diagnostics = check(fixture);
    expect(diagnostics).toEqual([{ file: fixture, line, message }]);
  });
});
