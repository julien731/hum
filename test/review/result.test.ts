import { describe, expect, it } from "vitest";
import {
  type CriterionVerdict,
  qaResult,
  type ReviewAnswer,
  readQaAnswer,
  readReviewAnswer,
  reviewResult,
  VERDICT_WORDS,
} from "../../src/review/result.js";

const fence = (value: unknown, language = "json") => `\`\`\`${language}\n${JSON.stringify(value, null, 2)}\n\`\`\``;

const passes = (id: string) => ({ id, verdict: "passes", evidence: `\`src/lists/tick.ts\` does it for ${id}.` });

const problemsOf = (read: { ok: true } | { ok: false; problems: string[] }) => (read.ok ? [] : read.problems);

describe("a reviewer's answer", () => {
  const answer = {
    criteria: [passes("AC-2"), { id: "AC-1", verdict: "cant-tell", evidence: "No test shows the empty list." }],
    explanations: [{ id: "E1", accepted: false, reason: "The list is still sorted by aisle." }],
    findings: [
      { file: "src/lists/tick.ts", line: 12, severity: "major", why: "A ticked item is saved twice." },
      { file: "src/lists/tick.ts", line: 3, severity: "minor", why: "The comment repeats the code." },
    ],
  };

  it("is read from the code block that ends the message, in the order the item lists its criteria", () => {
    const read = readReviewAnswer(`I read the diff first.\n\n${fence(answer)}\n`, ["AC-1", "AC-2"], ["E1"]);

    expect(read).toEqual({
      ok: true,
      answer: {
        verdicts: [
          { criterion: "AC-1", verdict: "cant-tell", evidence: "No test shows the empty list." },
          { criterion: "AC-2", verdict: "passes", evidence: "`src/lists/tick.ts` does it for AC-2." },
        ],
        findings: [
          { id: "F1", file: "src/lists/tick.ts", line: 12, severity: "major", why: "A ticked item is saved twice." },
          { id: "F2", file: "src/lists/tick.ts", line: 3, severity: "minor", why: "The comment repeats the code." },
        ],
        rulings: [{ id: "E1", accepted: false, reason: "The list is still sorted by aisle." }],
      },
    });
  });

  it("takes the last block when the message holds several", () => {
    const draft = { criteria: [{ id: "AC-1", verdict: "fails", evidence: "A first guess." }] };
    const read = readReviewAnswer(
      `${fence(draft)}\n\nOn reflection:\n\n${fence({ criteria: [passes("AC-1")] })}`,
      ["AC-1"],
      [],
    );

    expect(read.ok && read.answer.verdicts[0]?.verdict).toBe("passes");
  });

  it("falls back on an earlier block when the last one isn't the answer", () => {
    const message = `${fence({ criteria: [passes("AC-1")] })}\n\nI ran nothing:\n\n\`\`\`\nnpm test\n\`\`\`\n\n\`\`\`json\n42\n\`\`\``;

    expect(readReviewAnswer(message, ["AC-1"], []).ok).toBe(true);
  });

  it("is read without a code block, from the first brace to the last", () => {
    const read = readReviewAnswer(
      `Here it is: ${JSON.stringify({ criteria: [passes("AC-1")] })} That is all.`,
      ["AC-1"],
      [],
    );

    expect(read).toEqual({
      ok: true,
      answer: {
        verdicts: [{ criterion: "AC-1", verdict: "passes", evidence: "`src/lists/tick.ts` does it for AC-1." }],
        findings: [],
        rulings: [],
      },
    });
  });

  it("reads a block that names no language", () => {
    expect(readReviewAnswer(fence({ criteria: [passes("AC-1")] }, ""), ["AC-1"], []).ok).toBe(true);
  });

  it.each([
    ["nothing but prose", "Every criterion passes."],
    ["JSON that doesn't parse", '```json\n{ "criteria": [ }\n```'],
    ["a brace that closes nothing", "It passes { more or less"],
    ["no text at all", ""],
  ])("is malformed with %s", (_, message) => {
    expect(readReviewAnswer(message, ["AC-1"], [])).toEqual({
      ok: false,
      problems: ["The answer holds no JSON object."],
    });
  });

  it("is malformed when it hasn't the shape asked for, and says where", () => {
    const wrong = {
      criteria: [{ id: "AC-1", verdict: "probably", evidence: " " }],
      findings: [{ file: "src/list.ts", line: 0, severity: "blocker", why: "It breaks." }],
    };

    const problems = problemsOf(readReviewAnswer(fence(wrong), ["AC-1"], []));

    expect(problems.map((problem) => problem.split(":")[0])).toEqual([
      "criteria.0.verdict",
      "criteria.0.evidence",
      "findings.0.line",
      "findings.0.severity",
    ]);
    expect(problems.every((problem) => problem.endsWith("."))).toBe(true);
  });

  it("is malformed when it is a list, or lacks its criteria", () => {
    expect(problemsOf(readReviewAnswer(fence([passes("AC-1")]), ["AC-1"], []))[0]).toMatch(/^The answer: /);
    expect(problemsOf(readReviewAnswer(fence({ findings: [] }), ["AC-1"], []))[0]).toMatch(/^criteria: /);
  });

  it("is malformed unless each criterion has one verdict, and no other has", () => {
    const answered = (...ids: string[]) => readReviewAnswer(fence({ criteria: ids.map(passes) }), ["AC-1", "AC-2"], []);

    expect(answered("AC-1")).toEqual({ ok: false, problems: ["It gives no verdict for AC-2."] });
    expect(answered("AC-1", "AC-2", "AC-1", "AC-1")).toEqual({
      ok: false,
      problems: ["It gives more than one verdict for AC-1."],
    });
    expect(answered("AC-1", "AC-2", "AC-9", "AC-9")).toEqual({
      ok: false,
      problems: ["It gives a verdict for AC-9, which isn't asked.", "It gives more than one verdict for AC-9."],
    });
    expect(answered()).toEqual({ ok: false, problems: ["It gives no verdict for AC-1, AC-2."] });
  });

  it("is malformed unless each explanation has one ruling, and no other has", () => {
    const ruled = (...ids: string[]) =>
      readReviewAnswer(
        fence({
          criteria: [passes("AC-1")],
          explanations: ids.map((id) => ({ id, accepted: true, reason: "The behaviour left the item." })),
        }),
        ["AC-1"],
        ["E1", "E2"],
      );

    expect(ruled()).toEqual({ ok: false, problems: ["It gives no ruling for E1, E2."] });
    expect(ruled("E2", "E1", "E3")).toEqual({
      ok: false,
      problems: ["It gives a ruling for E3, which isn't asked."],
    });
    const read = ruled("E2", "E1");
    expect(read.ok && read.answer.rulings.map((ruling) => ruling.id)).toEqual(["E1", "E2"]);
  });

  it("says everything that is missing at once", () => {
    const read = readReviewAnswer(fence({ criteria: [] }), ["AC-1"], ["E1"]);

    expect(read).toEqual({ ok: false, problems: ["It gives no verdict for AC-1.", "It gives no ruling for E1."] });
  });
});

describe("a checker's answer", () => {
  it("is a verdict for each criterion, in the item's order", () => {
    const message = fence({
      criteria: [
        { id: "AC-2", verdict: "fails", evidence: "`npm test -- clear` exits with 1." },
        { id: "AC-1", verdict: "passes", evidence: "Ticked an item, and it stayed ticked." },
      ],
    });

    expect(readQaAnswer(message, ["AC-1", "AC-2"])).toEqual({
      ok: true,
      answer: [
        { criterion: "AC-1", verdict: "passes", evidence: "Ticked an item, and it stayed ticked." },
        { criterion: "AC-2", verdict: "fails", evidence: "`npm test -- clear` exits with 1." },
      ],
    });
  });

  it("is malformed with no JSON, the wrong shape, or a criterion left out", () => {
    expect(readQaAnswer("All good.", ["AC-1"])).toEqual({ ok: false, problems: ["The answer holds no JSON object."] });
    expect(problemsOf(readQaAnswer(fence({ criteria: "all pass" }), ["AC-1"]))[0]).toMatch(/^criteria: /);
    expect(readQaAnswer(fence({ criteria: [passes("AC-1")] }), ["AC-1", "AC-2"])).toEqual({
      ok: false,
      problems: ["It gives no verdict for AC-2."],
    });
  });
});

describe("the strict result of a review", () => {
  const verdict = (criterion: string, verdict: CriterionVerdict["verdict"]): CriterionVerdict => ({
    criterion,
    verdict,
    evidence: "Read in `src/lists/tick.ts`.",
  });
  const clean: ReviewAnswer = {
    verdicts: [verdict("AC-1", "passes"), verdict("AC-2", "passes")],
    findings: [],
    rulings: [{ id: "E1", accepted: true, reason: "The sort left the item." }],
  };
  const finding = (severity: "major" | "minor") => ({ id: "F1", file: "src/list.ts", line: 4, severity, why: "Why." });

  it("passes when every criterion passes, nothing major is open and every explanation is accepted", () => {
    expect(reviewResult(clean)).toBe("passes");
    expect(reviewResult({ verdicts: [], findings: [], rulings: [] })).toBe("passes");
  });

  it("fails on a criterion that fails", () => {
    expect(reviewResult({ ...clean, verdicts: [verdict("AC-1", "passes"), verdict("AC-2", "fails")] })).toBe("fails");
  });

  it("fails on a criterion it can't tell", () => {
    expect(reviewResult({ ...clean, verdicts: [verdict("AC-1", "cant-tell")] })).toBe("fails");
  });

  it("fails on an open major finding", () => {
    expect(reviewResult({ ...clean, findings: [finding("minor"), finding("major")] })).toBe("fails");
  });

  it("passes with only minor findings", () => {
    expect(reviewResult({ ...clean, findings: [finding("minor"), finding("minor")] })).toBe("passes");
  });

  it("fails on an explanation the reviewer refuses", () => {
    const refused = { id: "E2", accepted: false, reason: "The test still covered the item." };

    expect(reviewResult({ ...clean, rulings: [...clean.rulings, refused] })).toBe("fails");
  });
});

describe("the result of a QA pass", () => {
  const verdict = (verdict: CriterionVerdict["verdict"]): CriterionVerdict => ({
    criterion: "AC-1",
    verdict,
    evidence: "Ran it.",
  });

  it("fails only on a criterion that fails when run", () => {
    expect(qaResult([verdict("passes"), verdict("passes")])).toBe("passes");
    expect(qaResult([verdict("passes"), verdict("cant-tell")])).toBe("passes");
    expect(qaResult([verdict("cant-tell"), verdict("fails")])).toBe("fails");
    expect(qaResult([])).toBe("passes");
  });
});

describe("a verdict in words", () => {
  it("reads as a person would write it", () => {
    expect(VERDICT_WORDS).toEqual({ passes: "passes", fails: "fails", "cant-tell": "can't tell" });
  });
});
