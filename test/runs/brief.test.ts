import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "../../src/formats/config.js";
import { parsePlan } from "../../src/formats/plan.js";
import { RunRecordSchema } from "../../src/model/records.js";
import { planSection, renderBrief, renderStanding } from "../../src/runs/brief.js";
import { repoRoot } from "../helpers.js";

const file = "hum/specs/shopping-list/plan.md";
const planText = readFileSync(join(repoRoot, "test/fixtures/valid", file), "utf8");

function parsed(text = planText) {
  const plan = parsePlan(text, file, "shopping-list").value;
  if (!plan) throw new Error("The plan no longer parses");
  const item = (id: string) => {
    const found = plan.items.find((candidate) => candidate.id === id);
    if (!found) throw new Error(`The plan has no ${id}`);
    return found;
  };
  return { plan, item };
}

describe("an item's part of the plan", () => {
  const { item } = parsed();

  it("is everything under its heading, up to the next item", () => {
    expect(planSection(planText, item("SL-2"))).toBe(`\`\`\`yaml
id: SL-2
type: build
depends_on:
  - item: SL-1
    reason: Needs the list that SL-1 creates.
footprint:
  areas: [lists]
\`\`\`

**Acceptance criteria**

- **AC-1.** Ticking an item crosses it out and keeps it on the list.
- **AC-2.** Clearing the list removes ticked items.

**Tests**

- End to end: tick, untick and clear.`);
  });

  it("runs to the end of the file for the last item", () => {
    const section = planSection(planText, item("SL-3"));
    expect(section).toMatch(/^```yaml\nid: SL-3\n/);
    expect(section).toMatch(/- None: the finding is reviewed, not merged\.$/);
  });

  it("reads a plan with Windows line endings the same", () => {
    const windows = planText.replace(/\n/g, "\r\n");
    expect(planSection(windows, parsed(windows).item("SL-2"))).toBe(planSection(planText, item("SL-2")));
  });

  it("keeps a criterion written over several lines, and a heading inside a code block", () => {
    const longer = planText.replace(
      "- **AC-2.** Clearing the list removes ticked items.",
      "- **AC-2.** Clearing the list removes ticked items,\n  and only those:\n\n  ```markdown\n  ## Not an item\n  ```",
    );
    const section = planSection(longer, parsed(longer).item("SL-2"));
    expect(section).toContain("removes ticked items,\n  and only those:");
    expect(section).toContain("  ## Not an item");
    expect(section).toMatch(/- End to end: tick, untick and clear\.$/);
    expect(section).not.toContain("SL-3");
  });
});

describe("the brief", () => {
  const { plan, item } = parsed();
  const brief = (id: string, limits = DEFAULT_LIMITS) =>
    renderBrief({ feature: "shopping-list", plan, planText, item: item(id), limits });

  it("gives an item's title, its part of the plan, what done means and the limits", () => {
    expect(brief("SL-2")).toBe(`SL-2: Tick items off
A build item of shopping-list, built on the branch hum/SL-2.

From hum/specs/shopping-list/plan.md, as approved:

  \`\`\`yaml
  id: SL-2
  type: build
  depends_on:
    - item: SL-1
      reason: Needs the list that SL-1 creates.
  footprint:
    areas: [lists]
  \`\`\`

  **Acceptance criteria**

  - **AC-1.** Ticking an item crosses it out and keeps it on the list.
  - **AC-2.** Clearing the list removes ticked items.

  **Tests**

  - End to end: tick, untick and clear.

Shared files its footprint touches
  src/i18n/en.json (add-only): Every screen adds its own strings. Only add to it, and keep both sides when it conflicts.
  db/migrations/ (serial): Migrations run in order. Items that change it run one after another.

Done means
  Every acceptance criterion has evidence, the project's checks and CI pass, and the final review leaves no major finding open. How to get there is yours to choose.

Limits
  2 local fix rounds, 2 CI fix rounds, 3 review cycles, 6h of run time, not counting time spent blocked, and no limit on spending.
  At a limit Hum stops the item and asks a person. To stop and ask one yourself:
    hum item block SL-2 --reason "<why>" --question "<what to ask>"
  To file work you find outside this item, or a problem with Hum itself: hum report
`);
  });

  it("gives every shared-file rule to an item whose footprint lists no path", () => {
    expect(item("SL-2").footprint.paths).toEqual([]);
    expect(brief("SL-2")).toContain("  src/i18n/en.json (add-only)");
    expect(brief("SL-2")).toContain("  db/migrations/ (serial)");
  });

  it("says so when no shared file is touched", () => {
    const narrower = planText.replace("paths: [src/lists/, db/migrations/]", "paths: [src/lists/]");
    const again = parsed(narrower);
    const text = renderBrief({
      feature: "shopping-list",
      plan: again.plan,
      planText: narrower,
      item: again.item("SL-1"),
      limits: DEFAULT_LIMITS,
    });
    expect(text).toContain("Shared files its footprint touches\n  none\n");
  });

  it("gives the shared-file rules that touch the item's footprint, and no others", () => {
    const text = brief("SL-1");
    expect(text).toContain(
      "Shared files its footprint touches\n  db/migrations/ (serial): Migrations run in order. Items that change it run one after another.\n",
    );
    expect(text).not.toContain("src/i18n/en.json");
  });

  it("says how to treat a file items only add to", () => {
    const wider = planText.replace("paths: [src/lists/, db/migrations/]", "paths: [src/lists/, src/i18n/]");
    const again = parsed(wider);
    const text = renderBrief({
      feature: "shopping-list",
      plan: again.plan,
      planText: wider,
      item: again.item("SL-1"),
      limits: DEFAULT_LIMITS,
    });
    expect(text).toContain(
      "  src/i18n/en.json (add-only): Every screen adds its own strings. Only add to it, and keep both sides when it conflicts.\n",
    );
    expect(text).not.toContain("db/migrations/ (serial)");
  });

  it("says what a spike is done with", () => {
    const text = brief("SL-3");
    expect(text).toContain("SL-3: Spike on unit conversion\nA spike of shopping-list, built on the branch hum/SL-3.\n");
    expect(text).toContain(
      "Done means\n  The question is answered by a finding written into the plan or the spec through a pull request. The prototype is thrown away.\n",
    );
  });

  it("gives the project's own limits", () => {
    expect(brief("SL-2", { localFixRounds: 1, ciFixRounds: 0, reviewCycles: 1, hours: 0.5, spendUsd: 3 })).toContain(
      "Limits\n  1 local fix round, 0 CI fix rounds, 1 review cycle, 30m of run time, not counting time spent blocked, and $3.00 of reported spending.\n",
    );
  });
});

describe("where an item stands", () => {
  const run = RunRecordSchema.parse(JSON.parse(readFileSync(join(repoRoot, "test/fixtures/records/run.json"), "utf8")));
  const [item] = run.items;
  if (!item) throw new Error("The run fixture has no item");
  const question = { ref: "c1", id: "q1", by: "olive", closed: false };

  it("lists the steps, the counts, the pull request, the block and the questions with their answers", () => {
    const questions = [
      {
        ...question,
        closed: true,
        question: "Do ticked items stay on the list?",
        answers: [
          { by: "colin", body: "Yes, crossed out.\nUntil the list is cleared." },
          { by: "olive", body: "Agreed." },
        ],
      },
      { ...question, ref: "c4", id: "q2", question: "SL-2 reached its limit.\nWhat next?", answers: [] },
    ];
    expect(renderStanding({ run, item, pullRequest: { number: 14, state: "draft" }, questions })).toBe(`Where it stands
  Run SL-2-20261201T094100Z, started 2026-12-01T09:41:00Z.
  Steps
    build: strong-reasoning, claude-code, claude-opus-5-5, from 2026-12-01T09:41:00Z to 2026-12-01T10:02:00Z
    review: different-family, codex, gpt-5.5, from 2026-12-01T10:02:00Z to 2026-12-01T10:06:00Z
    build: strong-reasoning, opencode, model not reported, from 2026-12-01T10:06:00Z to 2026-12-01T10:12:00Z
  Counted: 2 local fix rounds, 0 CI fix rounds, 1 review cycle.
  Pull request: #14, a draft.
  Blocked: It reached its limit of 2 local fix rounds.
  Questions and answers
    Asked by olive:
      Do ticked items stay on the list?
    Answered by colin:
      Yes, crossed out.
      Until the list is cleared.
    Answered by olive:
      Agreed.
    Asked by olive:
      SL-2 reached its limit.
      What next?
    Not answered yet.
`);
  });

  it("says so when there is no pull request, no block and no question", () => {
    const { outcome: _, blockedReason: __, ...moving } = item;
    const open = {
      ...moving,
      steps: [{ step: "build", role: "strong-reasoning" as const, startedAt: "2026-12-01T09:41:00Z" }],
    };
    expect(renderStanding({ run, item: open, pullRequest: undefined, questions: [] })).toBe(`Where it stands
  Run SL-2-20261201T094100Z, started 2026-12-01T09:41:00Z.
  Steps
    build: strong-reasoning, no agent tool, model not reported, since 2026-12-01T09:41:00Z
  Counted: 2 local fix rounds, 0 CI fix rounds, 1 review cycle.
  Pull request: none yet.
`);
  });

  it.each([
    ["ready", "marked ready for review"],
    ["merged", "merged"],
    ["closed", "closed without being merged"],
  ] as const)("says a pull request is %s", (state, words) => {
    expect(renderStanding({ run, item, pullRequest: { number: 14, state }, questions: [] })).toContain(
      `  Pull request: #14, ${words}.\n`,
    );
  });
});
