import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  deviationsIn,
  type Evidence,
  parseEvidence,
  renderEvidence,
  updateEvidence,
} from "../../src/formats/evidence.js";
import { repoRoot } from "../helpers.js";

const evidence: Evidence = {
  item: "SL-2",
  intent: "Lets a cook tick items off the list while shopping.",
  proof: "- `npm test`: 48 passed\n- End to end: tick, untick, clear (screenshot below)",
  risk: { level: "low", notes: "Touches only the list screen." },
  aiDisclosure: "Written by an agent on the strong-reasoning role, reviewed by one on different-family.",
  reviewFocus: "`src/lists/tick.ts`: the clear-list query.",
};

describe("evidence", () => {
  it("round-trips through a pull-request description", () => {
    const text = renderEvidence(evidence);
    expect(text).toMatch(/^<!-- hum:evidence item=SL-2 -->\n\n## Intent\n\n/);
    expect(parseEvidence(text)).toEqual({ ok: true, evidence });
  });

  it("parses the fixture, and writes it back as it was", () => {
    const fixture = readFileSync(join(repoRoot, "test/fixtures/evidence.md"), "utf8");
    const parsed = parseEvidence(fixture);
    expect(parsed).toMatchObject({
      ok: true,
      evidence: {
        item: "SL-2",
        commit: "3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c",
        checks: ["Tests: passed", "Lint: passed", "The guard on tests: passed", "The comment check: passed"],
        risk: {
          level: "low",
          notes: "Touches only the list screen and one new column.",
          alwaysShown: ["Migration: `db/migrations/004_ticked.sql`."],
        },
        aiDisclosure:
          "Built by Claude Code with opus (strong-reasoning role). Reviewed by Codex CLI with gpt-5.5 (different-family role). QA pass by Claude Code with opus (strong-reasoning role).",
      },
    });
    expect(parsed.ok && parsed.evidence.proof).toMatch(/^- AC-1: [\s\S]*only the ticked items go\.$/);
    expect(parsed.ok && parsed.evidence.deviations).toMatch(
      /^- `src\/lists\/list\.test\.ts`: [\s\S]*tested with it\.$/,
    );
    expect(parsed.ok && renderEvidence(parsed.evidence)).toBe(fixture);
  });

  it("leaves out the AI disclosure when the project turns it off", () => {
    const { aiDisclosure: _, ...withoutDisclosure } = evidence;
    const text = renderEvidence(withoutDisclosure);
    expect(text).not.toContain("AI disclosure");
    expect(parseEvidence(text)).toEqual({ ok: true, evidence: { ...withoutDisclosure, aiDisclosure: undefined } });
  });

  it("keeps a risk with no notes", () => {
    const quiet = { ...evidence, risk: { level: "high" as const, notes: "" } };
    expect(parseEvidence(renderEvidence(quiet))).toEqual({ ok: true, evidence: quiet });
  });

  it("still parses after a person edits it", () => {
    const edited = renderEvidence(evidence)
      .replace("## Intent", "Some text a person wrote above.\n\n## intent")
      .replace("## Where to look", "## Screenshots\n\n![list](x.png)\n\n## WHERE TO LOOK")
      .replace("**Level:** low", "**Level:** Medium")
      .replace("the clear-list query.", "the clear-list query.\n\nAlso the migration.")
      .replaceAll("\n", "\r\n");
    const parsed = parseEvidence(edited);
    expect(parsed).toEqual({
      ok: true,
      evidence: {
        ...evidence,
        risk: { level: "medium", notes: evidence.risk.notes },
        reviewFocus: "`src/lists/tick.ts`: the clear-list query.\n\nAlso the migration.",
      },
    });
  });

  it("ignores headings inside code blocks", () => {
    const text = renderEvidence({ ...evidence, proof: "```\n## Intent\nlog line\n```" });
    const parsed = parseEvidence(text);
    expect(parsed.ok && parsed.evidence.proof).toBe("```\n## Intent\nlog line\n```");
    expect(parsed.ok && parsed.evidence.intent).toBe(evidence.intent);
  });

  it.each([
    [
      "the marker is gone",
      (t: string) => t.replace("<!-- hum:evidence item=SL-2 -->", ""),
      "has no Hum evidence marker",
    ],
    ["a section was deleted", (t: string) => t.replace("## Proof", "## Testing"), 'missing "## Proof"'],
    ["the risk level is unknown", (t: string) => t.replace("**Level:** low", "**Level:** tiny"), "must start with"],
    ["the risk level is gone", (t: string) => t.replace("**Level:** low\n\n", ""), "must start with"],
  ])("fails clearly when %s", (_, edit, error) => {
    const parsed = parseEvidence(edit(renderEvidence(evidence)));
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? "" : parsed.error).toContain(error);
  });

  const full: Evidence = {
    ...evidence,
    commit: "3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c",
    checks: ["Tests: passed", "The guard on tests: passed"],
    deviations: '- `src/lists/list.test.ts`: the test "sorts by aisle" is gone, with the code it tested.',
    risk: { level: "medium", notes: "A new column.", alwaysShown: ["Migration: `db/migrations/004_ticked.sql`."] },
  };

  it("round-trips with the commit its proof is for, the checks, the deviations and what is always shown", () => {
    const text = renderEvidence(full);

    expect(text).toContain("## Proof\n\n**Commit:** 3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c\n\n- `npm test`");
    expect(text).toContain(
      "### Checks\n\n- Tests: passed\n- The guard on tests: passed\n\n## Deviations\n\n- `src/lists",
    );
    expect(text).toContain(
      "A new column.\n\n### Always shown\n\n- Migration: `db/migrations/004_ticked.sql`.\n\n## AI",
    );
    expect(parseEvidence(text)).toEqual({ ok: true, evidence: full });
  });

  it("keeps the new parts apart from what a person adds around them", () => {
    const edited = renderEvidence(full)
      .replace("- `npm test`: 48 passed", "Checked by hand on a phone too.\n\n- `npm test`: 48 passed")
      .replace("### Checks", "### checks")
      .replace("A new column.", "A new column.\n\n### Rollback\n\nDrop the column.")
      .replace("## Deviations\n\n", "## Deviations\n\nAgreed with Olive:\n\n")
      .replaceAll("\n", "\r\n");

    expect(parseEvidence(edited)).toEqual({
      ok: true,
      evidence: {
        ...full,
        proof: `Checked by hand on a phone too.\n\n${full.proof}`,
        deviations: `Agreed with Olive:\n\n${full.deviations}`,
        risk: { ...full.risk, notes: "A new column.\n\n### Rollback\n\nDrop the column." },
      },
    });
  });

  it("still reads a description written before the commit and the deviations were part of it", () => {
    const old = [
      "<!-- hum:evidence item=SL-2 -->",
      "## Intent\n\nLets a cook tick items off the list.",
      "## Proof\n\n- `npm test`: 48 passed, 0 failed.",
      "## Risk\n\n**Level:** low\n\nTouches only the list screen.",
      "## Where to look\n\n`src/lists/clear.ts`.",
    ].join("\n\n");

    const parsed = parseEvidence(old);

    expect(parsed).toEqual({
      ok: true,
      evidence: {
        item: "SL-2",
        intent: "Lets a cook tick items off the list.",
        proof: "- `npm test`: 48 passed, 0 failed.",
        risk: { level: "low", notes: "Touches only the list screen." },
        aiDisclosure: undefined,
        reviewFocus: "`src/lists/clear.ts`.",
      },
    });
    expect(parsed.ok && "commit" in parsed.evidence).toBe(false);
    expect(parsed.ok && "deviations" in parsed.evidence).toBe(false);
  });

  it("doesn't take a line of the proof that only looks like a commit for one", () => {
    const parsed = parseEvidence(renderEvidence({ ...evidence, proof: "**Commit:** see below\n\n- `npm test`" }));

    expect(parsed.ok && parsed.evidence.commit).toBeUndefined();
    expect(parsed.ok && parsed.evidence.proof).toBe("**Commit:** see below\n\n- `npm test`");
  });

  const reviewed: Evidence = {
    ...full,
    review: [
      "**Commit:** 3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c",
      "",
      "The final review passed in cycle 2, as a light review of 48 changed lines. The QA pass passed.",
      "",
      "| Criterion | Review | QA pass |",
      "|---|---|---|",
      "| AC-1 | passes | passes |",
      "| AC-2 | passes | can't tell |",
    ].join("\n"),
    disagreements: ["AC-2: the review says it passes, the QA pass can't tell."],
  };

  it("holds what the review and the QA pass said, between the risk and the AI disclosure", () => {
    const text = renderEvidence(reviewed);

    expect(text).toContain(
      "- Migration: `db/migrations/004_ticked.sql`.\n\n## Review\n\n**Commit:** 3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c\n\nThe final review",
    );
    expect(text).toContain("| AC-2 | passes | can't tell |\n\n## AI disclosure\n\nWritten by an agent");
    expect(parseEvidence(text)).toEqual({ ok: true, evidence: reviewed });
  });

  it("lists the criteria the two passes disagree on at the end of where to look", () => {
    const text = renderEvidence(reviewed);

    expect(
      text.endsWith(
        "## Where to look\n\n`src/lists/tick.ts`: the clear-list query.\n\n### Review and QA disagree\n\n- AC-2: the review says it passes, the QA pass can't tell.\n",
      ),
    ).toBe(true);
  });

  it("has no Review section and no list of disagreements until Hum writes them", () => {
    const text = renderEvidence({ ...reviewed, review: undefined, disagreements: [] });
    const parsed = parseEvidence(text);

    expect(text).not.toContain("## Review");
    expect(text).not.toContain("Review and QA disagree");
    expect(parsed.ok && "review" in parsed.evidence).toBe(false);
    expect(parsed.ok && "disagreements" in parsed.evidence).toBe(false);
  });

  it("keeps a person's own words on where to look apart from the disagreements", () => {
    const edited = renderEvidence(reviewed)
      .replace(
        "the clear-list query.",
        "the clear-list query.\n\nAlso the migration, says Olive.\n\n### Screens\n\nThe list screen.",
      )
      .replace("### Review and QA disagree", "### review and qa disagree")
      .replace("the QA pass can't tell.", "the QA pass\n  can't tell.\n- AC-1: added by hand.")
      .replaceAll("\n", "\r\n");

    const parsed = parseEvidence(edited);

    expect(parsed).toEqual({
      ok: true,
      evidence: {
        ...reviewed,
        reviewFocus:
          "`src/lists/tick.ts`: the clear-list query.\n\nAlso the migration, says Olive.\n\n### Screens\n\nThe list screen.",
        disagreements: ["AC-2: the review says it passes, the QA pass can't tell.", "AC-1: added by hand."],
      },
    });
  });

  it("doesn't take a line of a code block under the disagreements for one of them", () => {
    const edited = renderEvidence(reviewed).replace(
      "the QA pass can't tell.\n",
      "the QA pass can't tell.\n\n```\n- AC-9: only a log line\n```\n",
    );

    const parsed = parseEvidence(edited);

    expect(parsed.ok && parsed.evidence.disagreements).toHaveLength(1);
    expect(parsed.ok && parsed.evidence.disagreements?.[0]).toMatch(/^AC-2: the review says it passes, /);
  });

  it("finds the deviations in evidence that isn't complete yet", () => {
    expect(deviationsIn("## Intent\n\nA list.\n\n## deviations\n\n- `a.ts` cites AC-1.\n\n## Risk\n")).toBe(
      "- `a.ts` cites AC-1.",
    );
    expect(deviationsIn("## Intent\n\nA list.\n")).toBeUndefined();
    expect(deviationsIn("```\n## Deviations\n- hidden\n```\n")).toBeUndefined();
  });
});

describe("updating the evidence of a description", () => {
  const first: Evidence = {
    item: "SL-2",
    intent: "Lets a cook tick items off the list.",
    commit: "1111111111111111111111111111111111111111",
    proof: "- AC-1: unit tests.",
    checks: ["Tests: passed"],
    deviations: "None.",
    risk: { level: "low", notes: "Small.", alwaysShown: [] },
    aiDisclosure: "Built by Codex CLI with gpt-5.5 (strong-reasoning role).",
    reviewFocus: "`src/lists/tick.ts`.",
  };
  const second: Evidence = {
    ...first,
    commit: "2222222222222222222222222222222222222222",
    proof: "- AC-1: unit tests, and a test of the empty list.",
    risk: { level: "medium", notes: "Small.", alwaysShown: ["New dependency: `zod` in `package.json`."] },
  };

  it("gives a fresh description when there was none", () => {
    expect(updateEvidence("", first)).toBe(renderEvidence(first));
  });

  it("changes nothing when the evidence is the same", () => {
    expect(updateEvidence(renderEvidence(first), first)).toBe(renderEvidence(first));
  });

  it("rewrites each section in place, and keeps what a person wrote outside them", () => {
    const edited = renderEvidence(first)
      .replace("<!-- hum:evidence item=SL-2 -->", "Closes the shopping epic.\n\n<!-- hum:evidence item=SL-2 -->")
      .replace("## Risk", "## Screenshots\n\n![list](list.png)\n\n## risk")
      .concat("\n## Notes for the release\n\nMention the new tick box.\n");

    const updated = updateEvidence(edited, second);

    expect(updated).toBe(
      renderEvidence(second)
        .replace("<!-- hum:evidence item=SL-2 -->", "Closes the shopping epic.\n\n<!-- hum:evidence item=SL-2 -->")
        .replace("## Risk", "## Screenshots\n\n![list](list.png)\n\n## Risk")
        .concat("\n## Notes for the release\n\nMention the new tick box.\n"),
    );
    expect(parseEvidence(updated)).toEqual({ ok: true, evidence: second });
  });

  it("adds the sections an older description lacks, where they belong", () => {
    const old = [
      "<!-- hum:evidence item=SL-2 -->",
      "## Intent\n\nOld.",
      "## Proof\n\nOld.",
      "## Risk\n\n**Level:** low",
      "## Where to look\n\nOld.",
    ].join("\n\n");

    expect(updateEvidence(old, first)).toBe(renderEvidence(first));
  });

  it("takes the AI disclosure out once the project leaves it out", () => {
    const { aiDisclosure: _, ...quiet } = first;

    expect(updateEvidence(renderEvidence(first), quiet)).toBe(renderEvidence(quiet));
  });

  const handed: Evidence = {
    ...second,
    review: "**Commit:** 2222222222222222222222222222222222222222\n\nThe final review passed in cycle 1.",
    disagreements: ["AC-1: the review says it passes, the QA pass says it fails."],
  };

  it("adds the Review section after the risk, and the disagreements under a person's own words on where to look", () => {
    const edited = renderEvidence(second)
      .replace("## AI disclosure", "## Screenshots\n\n![list](list.png)\n\n## AI disclosure")
      .replace("`src/lists/tick.ts`.", "`src/lists/tick.ts`.\n\nAnd the empty list, says Olive.");
    const mine = { ...handed, reviewFocus: "`src/lists/tick.ts`.\n\nAnd the empty list, says Olive." };

    const updated = updateEvidence(edited, mine);

    expect(updated).toContain(
      "- New dependency: `zod` in `package.json`.\n\n## Review\n\n**Commit:** 2222222222222222222222222222222222222222\n\nThe final review passed in cycle 1.\n\n## Screenshots",
    );
    expect(
      updated.endsWith(
        "## Where to look\n\n`src/lists/tick.ts`.\n\nAnd the empty list, says Olive.\n\n### Review and QA disagree\n\n- AC-1: the review says it passes, the QA pass says it fails.\n",
      ),
    ).toBe(true);
    expect(parseEvidence(updated)).toEqual({ ok: true, evidence: mine });
  });

  it("takes the Review section and the disagreements out when a later push no longer has them", () => {
    expect(updateEvidence(renderEvidence(handed), second)).toBe(renderEvidence(second));
  });

  it("writes the review again in place when the commit changes", () => {
    const again = {
      ...handed,
      review: "**Commit:** 3333333333333333333333333333333333333333\n\nIt passed.",
      disagreements: [],
    };

    expect(updateEvidence(renderEvidence(handed), again)).toBe(renderEvidence(again));
  });

  it("keeps one copy of a section a person wrote twice: the last, which is the one read back", () => {
    const twice = renderEvidence(first).replace("## Risk", "## Proof\n\nA second proof.\n\n## Risk");
    const read = parseEvidence(twice);
    expect(read.ok && read.evidence.proof).toBe("A second proof.");

    const updated = updateEvidence(twice, second);

    expect(updated.match(/^## Proof$/gm)).toHaveLength(1);
    expect(updated.indexOf("## Proof")).toBeGreaterThan(updated.indexOf("## Deviations"));
    expect(parseEvidence(updated)).toEqual({ ok: true, evidence: second });
  });
});
