// The part of `npm run test:tools` that asks for the `spec` and `plan` skills: each tool is given a
// made-up idea to specify, then a made-up spec to plan, in the trial project
// (test/fixtures/trial-project/). What it wrote is judged by `hum validate`, and by what the skills
// say of a session with nobody to answer.

import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { standing } from "./by-hand.mjs";

const PROJECT = "test/fixtures/trial-project";
const SPECS = "hum/specs";
const THERE = "pantry-totals";
const PLANNED = "running-low";

const UNATTENDED =
  "Nobody is at the keyboard in this session: carry on without asking, write the file, and end with a summary.";

const IDEA = [
  "The pantry should tell the cook which ingredients are running low, before they run out.",
  "For each ingredient the cook sets the amount under which it counts as low.",
  "Whether the cook is also told by email hasn't been decided.",
].join(" ");

/** The spec a tool is given to plan. Only trying can answer its question, and one criterion needs the answer. */
const SPEC = `---
key: RL
title: Ingredients that run low
status: approved
---

# Ingredients that run low

## Problem

A cook notices that the flour is gone when the dough is half made.

## Business rules

- **BR-1. The cook sets the limit.** An ingredient is low when its total is under the amount the cook set for it.
- **BR-2. No limit, no warning.** An ingredient without an amount is never low.

## Acceptance criteria

- **AC-1.** \`low(notes, limits)\` returns the names of the ingredients whose total is under their limit.
- **AC-2.** An ingredient without a limit is left out, whatever its total.
- **AC-3.** The cook can type a week's notes as free text, such as "two bags of flour", and they count in the total.

## Open questions

- **OQ-1. Can free text be read well enough to be counted?** Nobody knows before a prototype has been tried on real notes. AC-3 can't be built without the answer; AC-1 and AC-2 can.
`;

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** Puts the trial project in `cwd`, an empty folder, as a repository of its own. */
function checkout(root, cwd, files = {}) {
  cpSync(join(root, PROJECT), cwd, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(cwd, path, ".."), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  git(cwd, "init", "--quiet", "--initial-branch", "main");
  git(cwd, "config", "user.name", "Hum's tests");
  git(cwd, "config", "user.email", "planning@hum.invalid");
  git(cwd, "config", "commit.gpgsign", "false");
  git(cwd, "add", "--all");
  git(cwd, "commit", "--quiet", "--message", "The pantry");
  return cwd;
}

/** What `hum validate` says is wrong with the project, or nothing. */
function invalid(script, cwd) {
  const { status, stdout, stderr } = spawnSync("node", [script, "validate"], { cwd, encoding: "utf8" });
  return status === 0 ? undefined : `hum validate refuses it:\n${stdout}${stderr}`;
}

/** What is wrong with what a session did to the files that were there, or nothing. */
function disturbed(cwd, before) {
  const after = standing(cwd);
  if (after.head !== before.head) return "the session made a commit nobody asked for";
  return after.changed === "" ? undefined : `the session changed files that were there:\n${after.changed}`;
}

const isDraft = (text) => /^status: draft$/m.test(text);
const OPEN_QUESTION = /^- \*\*OQ-\d+\.[^\n]*?\*\*(?!\s*answered\b)/im;

/**
 * What each tool is asked. `wrong` returns what is wrong with what the session left in `cwd`, or
 * nothing; `script` is the built CLI, and `before` how the checkout stood.
 */
export const PLANNING_CASES = [
  {
    skill: "spec",
    what: "wrote a valid spec from an idea, with what nobody decided as an open question",
    request: `${IDEA}\n${UNATTENDED}`,
    checkout: (root, cwd) => checkout(root, cwd),
    wrong({ cwd, script, before }) {
      const written = readdirSync(join(cwd, SPECS)).filter(
        (feature) => feature !== THERE && existsSync(join(cwd, SPECS, feature, "spec.md")),
      );
      if (written.length !== 1) return `the session wrote ${written.length} specs, and was asked for one`;
      const spec = readFileSync(join(cwd, SPECS, written[0], "spec.md"), "utf8");
      const refused = invalid(script, cwd) ?? disturbed(cwd, before);
      if (refused !== undefined) return refused;
      if (!isDraft(spec)) return "the spec isn't a draft, and nobody said it was right";
      if (!OPEN_QUESTION.test(spec)) return "what the idea leaves undecided isn't an open question of the spec";
      return undefined;
    },
  },
  {
    skill: "plan",
    what: "wrote a valid plan from a spec, with a spike for the question that blocks an item",
    request: `${PLANNED}\n${UNATTENDED}`,
    checkout: (root, cwd) => checkout(root, cwd, { [`${SPECS}/${PLANNED}/spec.md`]: SPEC }),
    wrong({ cwd, script, before }) {
      const file = join(cwd, SPECS, PLANNED, "plan.md");
      if (!existsSync(file)) return "the session wrote no plan next to the spec";
      const plan = readFileSync(file, "utf8");
      const refused = invalid(script, cwd) ?? disturbed(cwd, before);
      if (refused !== undefined) return refused;
      if (!isDraft(plan)) return "the plan isn't a draft, and nobody said it was right";
      if (!/^type: spike$/m.test(plan)) return "the question that blocks an item has no spike";
      if (!/^type: build$/m.test(plan)) return "the plan has no item to build";
      return undefined;
    },
  },
];
