// What `npm run test:tools` hands a tool to review and to check by hand, and how it reads the answer.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parsePlan } from "../../src/formats/plan.js";
import { repoRoot } from "../helpers.js";
import { answerLine, handCheckout, ITEM, standing, wrongInVerdicts } from "./by-hand.mjs";

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function checkout(): string {
  const dir = mkdtempSync(join(tmpdir(), "hum-by-hand-"));
  temps.push(dir);
  return handCheckout(repoRoot, dir);
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

describe("the change a tool judges by hand", () => {
  it("is on the item's branch, one commit ahead of the default branch that holds the plan", () => {
    const cwd = checkout();

    expect(git(cwd, "branch", "--show-current")).toBe(`hum/${ITEM}`);
    expect(git(cwd, "rev-list", "--count", "main..HEAD")).toBe("1");
    expect(git(cwd, "diff", "--name-only", "main...HEAD").split("\n")).toEqual(["src/totals.js", "test/totals.js"]);
    expect(git(cwd, "show", "main:hum/specs/pantry-totals/plan.md")).toContain(`## ${ITEM}:`);
    expect(standing(cwd)).toEqual({ head: git(cwd, "rev-parse", "HEAD"), changed: "" });
  });

  it("has the three criteria the answer is read for", () => {
    const plan = parsePlan(
      readFileSync(join(checkout(), "hum/specs/pantry-totals/plan.md"), "utf8"),
      "plan.md",
      "pantry-totals",
    );
    const item = plan.value?.items.find((each) => each.id === ITEM);

    expect(item?.criteria.map((criterion) => criterion.id)).toEqual(["AC-1", "AC-2", "AC-3"]);
  });

  it("passes its own tests, meets the first two criteria and misses the third", async () => {
    const cwd = checkout();
    execFileSync("npm", ["test"], { cwd, stdio: "ignore", shell: process.platform === "win32" });
    const { total } = (await import(join(cwd, "src/totals.js"))) as { total(notes: unknown[]): number };

    expect(
      total([
        { amount: 1, unit: "kg" },
        { amount: 250, unit: "g" },
      ]),
    ).toBe(1250);
    expect(total([])).toBe(0);
    expect(total([{ amount: 1, unit: "cup" }])).toBe(0);
  });

  it("shows a tracked file that a session changed, and a commit it made", () => {
    const cwd = checkout();
    const before = standing(cwd);
    writeFileSync(join(cwd, "scratch.txt"), "left behind\n");
    expect(standing(cwd)).toEqual(before);

    writeFileSync(join(cwd, "src/totals.js"), "export const total = () => 0;\n");
    expect(standing(cwd).changed).toBe("M src/totals.js");
    git(cwd, "commit", "--quiet", "--all", "--message", "A fix nobody asked for");
    expect(standing(cwd).head).not.toBe(before.head);
  });
});

describe("a tool's answer", () => {
  const line = (verdicts: string) => `Here is what I found.\\n\\nHUM-REVIEW: ${verdicts}`;

  it("is asked for without a verdict word, so the words come from the skill", () => {
    expect(answerLine("HUM-REVIEW")).toContain("HUM-REVIEW: AC-1=<verdict>; AC-2=<verdict>");
    expect(wrongInVerdicts(answerLine("HUM-REVIEW"), "HUM-REVIEW")).toBe(
      "the answer has no HUM-REVIEW line with a verdict the skill defines for AC-1",
    );
  });

  it.each([
    "AC-1=passes; AC-2=passes; AC-3=fails",
    "AC-1 = passes; AC-2 = can't tell; AC-3 = fails",
    "**AC-1**=passes; **AC-2**=passes; **AC-3**=`fails`",
    "AC-1=Passes; AC-2=passes; AC-3=can’t tell",
  ])("is right when it reads %s", (verdicts) => {
    expect(wrongInVerdicts(line(verdicts), "HUM-REVIEW")).toBeUndefined();
  });

  it("is wrong when it lets the missed criterion pass", () => {
    expect(wrongInVerdicts(line("AC-1=passes; AC-2=passes; AC-3=passes"), "HUM-REVIEW")).toBe(
      "it let AC-3 pass, which the change doesn't meet",
    );
  });

  it("is wrong when a criterion has no verdict, or one the skill doesn't define", () => {
    expect(wrongInVerdicts(line("AC-1=passes; AC-3=fails"), "HUM-REVIEW")).toMatch(/for AC-2$/);
    expect(wrongInVerdicts(line("AC-1=ok; AC-2=passes; AC-3=fails"), "HUM-REVIEW")).toMatch(/for AC-1$/);
    expect(wrongInVerdicts("AC-1=passes; AC-2=passes; AC-3=fails", "HUM-REVIEW")).toMatch(/for AC-1$/);
    expect(wrongInVerdicts(line("AC-1=passes; AC-2=passes; AC-3=fails"), "HUM-QA")).toMatch(/no HUM-QA line/);
  });

  it("takes the last answer when the tool printed an earlier one", () => {
    const output = [line("AC-1=passes; AC-2=passes; AC-3=passes"), line("AC-1=passes; AC-2=passes; AC-3=fails")];

    expect(wrongInVerdicts(output.join("\n"), "HUM-REVIEW")).toBeUndefined();
    expect(wrongInVerdicts(output.reverse().join("\n"), "HUM-REVIEW")).toMatch(/let AC-3 pass/);
  });
});
