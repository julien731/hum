import { describe, expect, it } from "vitest";
import {
  findingLine,
  NOT_INDEPENDENT,
  type PostedReview,
  postedReview,
  readReviews,
  renderReviewComment,
  rulingLine,
} from "../../src/review/comment.js";
import type { ReviewAnswer } from "../../src/review/result.js";

const COMMIT = "3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c";

const about = { item: "SL-2", cycle: 2, commit: COMMIT, depth: "light", independent: true, changedLines: 48 } as const;

const answer: ReviewAnswer = {
  verdicts: [
    { criterion: "AC-1", verdict: "passes", evidence: "`src/lists/tick.ts:12` saves the tick." },
    { criterion: "AC-2", verdict: "fails", evidence: "Clearing the list takes the unticked items too." },
  ],
  findings: [
    { id: "F1", file: "src/lists/clear.ts", line: 8, severity: "major", why: "The query has no `where ticked`." },
    { id: "F2", file: "src/lists/tick.ts", line: 3, severity: "minor", why: "The comment repeats the code." },
  ],
  rulings: [{ id: "E1", accepted: true, reason: "Sorting by aisle left the item." }],
};

const explanations = [{ id: "E1", about: 'The test "sorts by aisle" is gone from `src/lists/list.test.ts`' }];

const review = postedReview(about, answer, explanations);

describe("a review cycle's result", () => {
  it("is strict, and says what each ruling is about", () => {
    expect(review).toEqual({
      ...about,
      result: "fails",
      verdicts: answer.verdicts,
      findings: answer.findings,
      rulings: [{ ...answer.rulings[0], about: explanations[0]?.about }],
    });
    expect(postedReview(about, { ...answer, verdicts: [], findings: [] }, explanations).result).toBe("passes");
  });

  it("leaves a ruling's subject empty when no explanation has its ID", () => {
    expect(postedReview(about, answer, []).rulings).toEqual([{ ...answer.rulings[0], about: "" }]);
  });
});

describe("the comment a review leaves on the pull request", () => {
  it("names the item, the cycle, the commit and the result, then says why", () => {
    expect(renderReviewComment(review, "By Codex CLI with gpt-5.5.")).toBe(
      [
        `<!-- hum:review ${JSON.stringify(review)} -->`,
        "## Review of SL-2, cycle 2: fails",
        "",
        `A light review of \`${COMMIT}\`: 48 changed lines after the filter. By Codex CLI with gpt-5.5.`,
        "",
        "| Criterion | Verdict | Evidence |",
        "|---|---|---|",
        "| AC-1 | passes | `src/lists/tick.ts:12` saves the tick. |",
        "| AC-2 | fails | Clearing the list takes the unticked items too. |",
        "",
        "### Major findings",
        "",
        "- F1 (major) `src/lists/clear.ts:8`: The query has no `where ticked`.",
        "",
        "### Minor findings",
        "",
        "- F2 (minor) `src/lists/tick.ts:3`: The comment repeats the code.",
        "",
        "### Explanations in the evidence",
        "",
        '- The test "sorts by aisle" is gone from `src/lists/list.test.ts`: accepted. Sorting by aisle left the item.',
        "",
        "The item doesn't pass until every criterion passes, no major finding is open and every explanation is accepted.",
        "",
      ].join("\n"),
    );
  });

  it("is short when the review passes with nothing to report", () => {
    const clean = postedReview(
      { ...about, cycle: 1, depth: "full", changedLines: 1 },
      {
        verdicts: [{ criterion: "AC-1", verdict: "cant-tell", evidence: "Nothing shows it." }],
        findings: [],
        rulings: [],
      },
      [],
    );

    expect(
      renderReviewComment({ ...clean, result: "passes" }, undefined)
        .split("\n")
        .slice(1),
    ).toEqual([
      "## Review of SL-2, cycle 1: passes",
      "",
      `A full review of \`${COMMIT}\`: 1 changed line after the filter.`,
      "",
      "| Criterion | Verdict | Evidence |",
      "|---|---|---|",
      "| AC-1 | can't tell | Nothing shows it. |",
      "",
      "Every criterion passes and no major finding is open.",
      "",
    ]);
  });

  it("says so when the review wasn't independent", () => {
    const text = renderReviewComment({ ...review, independent: false }, undefined);

    expect(text).toContain(`after the filter.\n\n${NOT_INDEPENDENT}\n\n| Criterion |`);
    expect(renderReviewComment(review, undefined)).not.toContain("not independent");
  });

  it("keeps each verdict on one row of its table", () => {
    const text = renderReviewComment(
      {
        ...review,
        verdicts: [{ criterion: "AC-1", verdict: "passes", evidence: "Ran `a | b`.\n\n  It printed C:\\lists." }],
      },
      undefined,
    );

    expect(text).toContain("| AC-1 | passes | Ran `a \\| b`. It printed C:\\\\lists. |\n");
  });

  it("is read back as it was written", () => {
    const comments = [renderReviewComment(review, "By Codex CLI with gpt-5.5.")];

    expect(readReviews(comments, "SL-2")).toEqual([review]);
  });

  it("can't be ended early by what a reviewer wrote", () => {
    const hostile: PostedReview = {
      ...review,
      findings: [
        {
          id: "F1",
          file: "src/page.html",
          line: 2,
          severity: "major",
          why: 'It closes a comment --> and opens <script>alert("x")</script>\non two lines.',
        },
      ],
    };

    const text = renderReviewComment(hostile, undefined);
    const [marker = ""] = text.split("\n");

    expect(marker.indexOf("-->")).toBe(marker.length - 3);
    expect(marker).not.toMatch(/<(?!!-- hum:review )/);
    expect(readReviews([text], "SL-2")).toEqual([hostile]);
  });
});

describe("the reviews among a pull request's comments", () => {
  const first = renderReviewComment({ ...review, cycle: 1 }, undefined);
  const second = renderReviewComment({ ...review, cycle: 2, result: "passes" }, undefined);

  it("are the item's, oldest first, among whatever else was said", () => {
    const found = readReviews(["Looks good to me.", first, "Fixed in the next commit.", second], "SL-2");

    expect(found.map((each) => [each.cycle, each.result])).toEqual([
      [1, "fails"],
      [2, "passes"],
    ]);
  });

  it("leave out another item's", () => {
    expect(readReviews([first, second], "SL-3")).toEqual([]);
    expect(readReviews([renderReviewComment({ ...review, item: "SL-3" }, undefined), second], "SL-2")).toHaveLength(1);
  });

  it("leave out a marker that can't be read", () => {
    const comments = [
      "<!-- hum:review {not json} -->\n## Review of SL-2, cycle 1: passes",
      '<!-- hum:review {"item":"SL-2","cycle":1,"result":"passes"} -->',
      `<!-- hum:review ${JSON.stringify({ ...review, commit: "HEAD" })} -->`,
      `<!-- hum:review ${JSON.stringify({ ...review, result: "passed" })} -->`,
      "<!-- hum:review -->",
    ];

    expect(readReviews(comments, "SL-2")).toEqual([]);
  });

  it("find a marker a person wrote text above", () => {
    expect(readReviews([`Posting this again:\r\n\r\n${second.replaceAll("\n", "\r\n")}`], "SL-2")).toHaveLength(1);
  });

  it("don't take a marker quoted inside a line for one", () => {
    expect(readReviews([`> ${second}`, `The marker is \`${second.split("\n")[0]}\`.`], "SL-2")).toEqual([]);
  });
});

describe("a finding and a ruling on one line", () => {
  it("name the finding by its ID, how much it matters and where it starts", () => {
    expect(
      findingLine({ id: "F3", file: "src/list.ts", line: 40, severity: "minor", why: "A name\n  that misleads." }),
    ).toBe("F3 (minor) `src/list.ts:40`: A name that misleads.");
  });

  it("say whether an explanation was accepted, and why", () => {
    const ruling = { id: "E1", about: "A skipped test in `a.test.ts`", accepted: false, reason: "It still\napplies." };

    expect(rulingLine(ruling)).toBe("A skipped test in `a.test.ts`: refused. It still applies.");
    expect(rulingLine({ ...ruling, accepted: true })).toBe(
      "A skipped test in `a.test.ts`: accepted. It still applies.",
    );
  });
});
