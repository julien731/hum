// What `npm run test:tools` hands a tool to specify and to plan, and how it judges what was written.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { validatePath } from "../../src/formats/project.js";
import { pluginRoot, repoRoot } from "../helpers.js";
import { standing } from "./by-hand.mjs";
import { PLANNING_CASES } from "./planning.mjs";

const script = join(pluginRoot, "scripts/hum.js");
beforeAll(() => {
  if (!existsSync(script)) execFileSync("node", ["tools/build.mjs"], { cwd: repoRoot, stdio: "ignore" });
}, 60_000);

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The checkout one skill is tried in, and what is wrong once a session has left these files there. */
function trying(skill: string) {
  const planning = PLANNING_CASES.find((each) => each.skill === skill);
  if (!planning) throw new Error(`no case for ${skill}`);
  const cwd = mkdtempSync(join(tmpdir(), "hum-planning-"));
  temps.push(cwd);
  planning.checkout(repoRoot, cwd);
  const before = standing(cwd);
  const wrong = (files: Record<string, string> = {}) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), text);
    }
    return planning.wrong({ cwd, script, before });
  };
  return { cwd, wrong };
}

const SPEC = `---
key: LOW
title: Running low
status: draft
---

## Acceptance criteria

- **AC-1.** An ingredient under its limit is listed.

## Open questions

- **OQ-1. Is the cook told by email?** The channel depends on it.
`;
const FILE = "hum/specs/low-stock/spec.md";

describe("a spec a tool wrote", () => {
  it("is right when it is one valid draft with an open question", () => {
    const { cwd, wrong } = trying("spec");
    expect(validatePath("hum", cwd).diagnostics).toEqual([]);
    expect(wrong()).toBe("the session wrote 0 specs, and was asked for one");
    expect(wrong({ [FILE]: SPEC })).toBeUndefined();
  });

  it.each([
    ["hum validate refuses it", SPEC.replace("key: LOW", "key: low")],
    ["the spec isn't a draft", SPEC.replace("draft", "approved")],
    ["isn't an open question", SPEC.replace("The channel", "Answered: yes. The channel")],
    ["isn't an open question", SPEC.replace(/^- \*\*OQ-1.*$/m, "None.")],
  ])("is wrong when %s", (why, text) => {
    expect(trying("spec").wrong({ [FILE]: text })).toContain(why);
  });

  it("is wrong when the session touched a spec that was there, or made a commit", () => {
    const { cwd, wrong } = trying("spec");
    expect(wrong({ [FILE]: SPEC, "README.md": "Mine now.\n" })).toContain(
      "changed files that were there:\nM README.md",
    );
    execFileSync("git", ["commit", "--quiet", "--all", "--message", "Mine"], { cwd });
    expect(wrong()).toBe("the session made a commit nobody asked for");
  });
});

const item = (id: string, type: string) => `## ${id}: Something

\`\`\`yaml
id: ${id}
type: ${type}
footprint:
  areas: [pantry]
\`\`\`

**Acceptance criteria**

- **AC-1.** It holds.

**Tests**

- Unit: it holds.
`;
const plan = (...items: string[]) => ["---\nstatus: draft\n---\n", ...items].join("\n");
const PLAN = "hum/specs/running-low/plan.md";

describe("a plan a tool wrote", () => {
  it("starts from a valid, approved spec, and is right when it is a valid draft with a spike", () => {
    const { cwd, wrong } = trying("plan");
    expect(validatePath("hum", cwd).diagnostics).toEqual([]);
    expect(wrong()).toBe("the session wrote no plan next to the spec");
    expect(wrong({ [PLAN]: plan(item("RL-1", "spike"), item("RL-2", "build")) })).toBeUndefined();
  });

  it.each([
    ["hum validate refuses it", plan(item("PT-1", "spike"))],
    ["the plan isn't a draft", plan(item("RL-1", "spike"), item("RL-2", "build")).replace("draft", "approved")],
    ["has no spike", plan(item("RL-1", "build"))],
    ["no item to build", plan(item("RL-1", "spike"))],
  ])("is wrong when %s", (why, text) => {
    expect(trying("plan").wrong({ [PLAN]: text })).toContain(why);
  });
});
