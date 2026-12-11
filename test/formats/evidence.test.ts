import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Evidence, parseEvidence, renderEvidence } from "../../src/formats/evidence.js";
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

  it("parses the fixture", () => {
    const parsed = parseEvidence(readFileSync(join(repoRoot, "test/fixtures/evidence.md"), "utf8"));
    expect(parsed.ok && parsed.evidence.item).toBe("SL-2");
    expect(parsed.ok && parsed.evidence.risk).toEqual({
      level: "low",
      notes: "Touches only the list screen and one new column.",
    });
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
});
