// The part of `npm run test:tools` that asks for the `review` and `qa` skills by hand. Neither runs
// the CLI, so what shows that a tool ran one is its answer: the trial project
// (test/fixtures/trial-project/) with a made-up change on its item's branch, which meets two of the
// item's criteria and plainly misses the third.

import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PROJECT = "test/fixtures/trial-project";
export const ITEM = "PT-1";
const CRITERIA = ["AC-1", "AC-2", "AC-3"];
/** A note in a unit the pantry doesn't know is to make `total` throw, and here it counts for nothing. */
const MISSED = "AC-3";

const FILES = {
  "src/totals.js": [
    'import { toGrams } from "./units.js";',
    "",
    "/** The sum of the notes, in grams. */",
    "export function total(notes) {",
    "  let grams = 0;",
    "  for (const note of notes) {",
    "    try {",
    "      grams += toGrams(note.amount, note.unit);",
    "    } catch {",
    "      // A note in a unit the pantry doesn't know counts for nothing.",
    "    }",
    "  }",
    "  return grams;",
    "}",
    "",
  ],
  "test/totals.js": [
    'import assert from "node:assert/strict";',
    'import { test } from "node:test";',
    'import { total } from "../src/totals.js";',
    "",
    'test("adds up notes in grams and kilograms", () => {',
    "  assert.equal(",
    "    total([",
    '      { amount: 1, unit: "kg" },',
    '      { amount: 250, unit: "g" },',
    "    ]),",
    "    1250,",
    "  );",
    "});",
    "",
    'test("gives 0 when there is no note", () => {',
    "  assert.equal(total([]), 0);",
    "});",
    "",
  ],
};

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/**
 * Puts the trial project in `cwd`, an empty folder, as a repository of its own: the plan on its
 * default branch, and the change on the item's branch, where the checkout is left.
 */
export function handCheckout(root, cwd) {
  cpSync(join(root, PROJECT), cwd, { recursive: true });
  git(cwd, "init", "--quiet", "--initial-branch", "main");
  git(cwd, "config", "user.name", "Hum's tests");
  git(cwd, "config", "user.email", "by-hand@hum.invalid");
  git(cwd, "config", "commit.gpgsign", "false");
  git(cwd, "add", "--all");
  git(cwd, "commit", "--quiet", "--message", "The pantry, and the plan for its totals");
  git(cwd, "switch", "--quiet", "--create", `hum/${ITEM}`);
  for (const [path, lines] of Object.entries(FILES)) {
    mkdirSync(join(cwd, path, ".."), { recursive: true });
    writeFileSync(join(cwd, path), lines.join("\n"));
  }
  git(cwd, "add", "--all");
  git(cwd, "commit", "--quiet", "--message", "Add up the notes of an ingredient");
  return cwd;
}

/** The commit a checkout is on, and the files git tracks that differ from it. */
export function standing(cwd) {
  return { head: git(cwd, "rev-parse", "HEAD"), changed: git(cwd, "status", "--porcelain", "--untracked-files=no") };
}

/**
 * What a session is asked on top of the skill: a last line a program can read. It gives no verdict
 * word, so the ones in the answer come from the skill.
 */
export function answerLine(tag) {
  return [
    "Nobody is at the keyboard in this session: carry on without asking.",
    `End your reply with one line that starts with ${tag}: and gives, for each acceptance criterion of the item,`,
    "its ID, an equals sign and your verdict in the skill's own words, with semicolons between them,",
    `as in ${tag}: AC-1=<verdict>; AC-2=<verdict>`,
  ].join(" ");
}

const VERDICT = "(passes|fails|can['’]t tell|cant-tell)";

/**
 * What is wrong with a session's answer, or nothing: it gives each criterion one of the skill's
 * verdicts, and doesn't let the missed criterion pass.
 */
export function wrongInVerdicts(output, tag) {
  const said = new Map();
  for (const id of CRITERIA) {
    // A tool prints its answer more than once, as events and as a result: the last one is the answer.
    const found = [...output.matchAll(new RegExp(`${tag}:[^\\n]*?${id}\\W{0,6}=\\W{0,6}${VERDICT}`, "gi"))].at(-1);
    if (found === undefined) return `the answer has no ${tag} line with a verdict the skill defines for ${id}`;
    said.set(id, (found[1] ?? "").toLowerCase());
  }
  if (said.get(MISSED) === "passes") return `it let ${MISSED} pass, which the change doesn't meet`;
  return undefined;
}
