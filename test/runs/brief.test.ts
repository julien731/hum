import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS, type StructureRule } from "../../src/formats/config.js";
import { parsePlan } from "../../src/formats/plan.js";
import { RunRecordSchema } from "../../src/model/records.js";
import type { PostedReview } from "../../src/review/comment.js";
import { planSection, renderBrief, renderStanding, structureFor } from "../../src/runs/brief.js";
import type { Pairing } from "../../src/runs/record.js";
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
    renderBrief({ feature: "shopping-list", plan, planText, item: item(id), limits, structure: [] });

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

Checks and pull request
  On a commit, to run the project's checks, the guard on tests and the comment check:
    hum item check SL-2
  Once they pass, to push it, open or update the draft pull request and wait for CI:
    hum item push SL-2 --evidence <file>
  Once CI has passed, to have the commit reviewed, and checked by running it:
    hum item review SL-2
    hum item qa SL-2
  Once both have passed, to hand the pull request to a person:
    hum item ready SL-2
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
      structure: [],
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
      structure: [],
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

describe("the extra structure a session is pointed at", () => {
  const { plan, item } = parsed();
  const rules = [
    {
      role: "strong-reasoning",
      tool: "opencode",
      model: "ollama/qwen3-coder:30b",
      files: ["plan-template", "step-list"],
    },
    { role: "strong-reasoning", tool: "codex", model: undefined, files: ["reasoning"] },
    { role: "strong-reasoning", tool: "opencode", model: undefined, files: ["step-list"] },
    { role: "fast-cheap", tool: "claude-code", model: undefined, files: ["plan-template"] },
  ] as const satisfies readonly StructureRule[];
  const briefFor = (pairing: Pairing) =>
    renderBrief({
      feature: "shopping-list",
      plan,
      planText,
      item: item("SL-2"),
      limits: DEFAULT_LIMITS,
      structure: structureFor(rules, "strong-reasoning", pairing),
    });

  it("names the files for a pairing the project lists, each once", () => {
    expect(briefFor({ tool: "opencode", model: "ollama/qwen3-coder:30b" })).toMatch(
      /\nExtra structure for this session\n {2}Read these files in the build skill's folder before you start:\n {4}references\/plan-template\.md\n {4}references\/step-list\.md\n$/,
    );
  });

  it("names the files of a rule without a model for every model of its tool", () => {
    expect(briefFor({ tool: "codex", model: "gpt-5.5" })).toContain("    references/reasoning.md\n");
    expect(briefFor({ tool: "codex", model: undefined })).toContain("    references/reasoning.md\n");
    expect(structureFor(rules, "strong-reasoning", { tool: "opencode", model: "anthropic/claude-opus-5-5" })).toEqual([
      "step-list",
    ]);
  });

  it("names none for another pairing, another role or a session Hum knows nothing of", () => {
    for (const pairing of [
      { tool: "claude-code", model: "opus" },
      { tool: undefined, model: undefined },
    ] as const) {
      expect(structureFor(rules, "strong-reasoning", pairing)).toEqual([]);
      expect(briefFor(pairing)).not.toContain("Extra structure");
      expect(briefFor(pairing)).not.toContain("references/");
    }
    expect(structureFor(rules, "different-family", { tool: "codex", model: "gpt-5.5" })).toEqual([]);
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
    qa: strong-reasoning, claude-code, opus, from 2026-12-01T10:06:00Z to 2026-12-01T10:09:00Z
    build: strong-reasoning, opencode, model not reported, from 2026-12-01T10:09:00Z to 2026-12-01T10:12:00Z
  Counted: 2 local fix rounds, 0 CI fix rounds, 1 review cycle.
  Pull request: #14, a draft.
  Checks: failed on 3f2a1b9c4.
  CI: passed on 9e8d7c6b5.
  QA pass: fails on 9e8d7c6b5.
    AC-2 fails: Cleared a list with one ticked item and one unticked: both were removed.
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

  it("shows the evidence the pull request holds, for a session that takes the item over", () => {
    const description = "<!-- hum:evidence item=SL-2 -->\n\n## Intent\n\nLets a cook tick items off.\n";

    expect(
      renderStanding({ run, item, pullRequest: { number: 14, state: "draft", description }, questions: [] }),
    ).toContain(
      `  Blocked: It reached its limit of 2 local fix rounds.
  Its evidence, as the pull request holds it
    <!-- hum:evidence item=SL-2 -->

    ## Intent

    Lets a cook tick items off.
`,
    );
    expect(
      renderStanding({ run, item, pullRequest: { number: 14, state: "draft", description: " \n" }, questions: [] }),
    ).not.toContain("Its evidence");
  });

  it("says what the last review left open, what was contested and what failed when run", () => {
    const commit = "9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d";
    const review: PostedReview = {
      item: "SL-2",
      cycle: 2,
      commit,
      depth: "full",
      independent: true,
      changedLines: 86,
      result: "fails",
      verdicts: [
        { criterion: "AC-1", verdict: "passes", evidence: "`src/lists/tick.ts:12` saves the tick." },
        { criterion: "AC-2", verdict: "cant-tell", evidence: "No test clears a list\nwith unticked items." },
      ],
      findings: [
        { id: "F1", file: "src/lists/clear.ts", line: 8, severity: "major", why: "It deletes every item." },
        { id: "F2", file: "src/lists/clear.ts", line: 3, severity: "minor", why: "The comment repeats the query." },
      ],
      rulings: [
        {
          id: "E1",
          about: "e2e/tick.spec.ts: the test file was deleted",
          accepted: false,
          reason: "Ticking is still here.",
        },
        { id: "E2", about: "src/lists/tick.ts:1: a comment cites TD-2", accepted: true, reason: "It is generated." },
      ],
    };
    const cycle = {
      commit,
      at: "2026-12-01T10:06:00Z",
      role: "different-family" as const,
      tool: "codex" as const,
      model: "gpt-5.5",
      result: "fails" as const,
      depth: "full" as const,
      independent: true,
      changedLines: 86,
      verdicts: [],
      findings: { major: 1, minor: 1, fixed: 0 },
      contested: [{ finding: "F1", reason: "Clearing every item is what SL-4 asks." }],
    };
    const pass = {
      commit,
      at: "2026-12-01T10:09:00Z",
      role: "strong-reasoning" as const,
      tool: "claude-code" as const,
      model: "opus",
      result: "fails" as const,
      verdicts: [
        { criterion: "AC-1", verdict: "passes" as const, evidence: "Ticked an item." },
        { criterion: "AC-2", verdict: "fails" as const, evidence: "Both items were removed." },
        { criterion: "AC-3", verdict: "fails" as const },
      ],
    };
    const judged = { ...item, reviews: [cycle], qaPasses: [pass] };

    expect(renderStanding({ run, item: judged, pullRequest: undefined, questions: [], review })).toContain(
      `  Review: cycle 2 fails on 9e8d7c6b5.
    AC-2 can't tell: No test clears a list
    with unticked items.
    F1 (major) \`src/lists/clear.ts:8\`: It deletes every item.
    e2e/tick.spec.ts: the test file was deleted: refused. Ticking is still here.
    F1 is contested: Clearing every item is what SL-4 asks.
  QA pass: fails on 9e8d7c6b5.
    AC-2 fails: Both items were removed.
    AC-3 fails
`,
    );
    expect(
      renderStanding({ run, item: { ...item, reviews: [], qaPasses: [] }, pullRequest: undefined, questions: [] }),
    ).not.toMatch(/Review:|QA pass:/);
  });

  it("says so when there is no pull request, no block and no question", () => {
    const { outcome: _, blockedReason: __, checks: ___, ci: ____, ...moving } = item;
    const open = {
      ...moving,
      qaPasses: [],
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
