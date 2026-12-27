// What a reviewer and a checker answer, read from an agent's last message and checked before
// anything is counted on it. The strict result is worked out here, not taken from the agent (M2/BR-5).

import { z } from "zod";
import { type PassResult, VERDICTS, type Verdict } from "../model/records.js";

export const SEVERITIES = ["major", "minor"] as const;
/** `minor` costs a later reader time without misleading them, and doesn't fail an item (M2/TD-12). */
export type Severity = (typeof SEVERITIES)[number];

const text = z.string().trim().min(1);

const CriterionSchema = z.object({ id: text, verdict: z.enum(VERDICTS), evidence: text });

const ReviewAnswerSchema = z.object({
  criteria: z.array(CriterionSchema),
  explanations: z.array(z.object({ id: text, accepted: z.boolean(), reason: text })).default([]),
  findings: z
    .array(z.object({ file: text, line: z.int().positive(), severity: z.enum(SEVERITIES), why: text }))
    .default([]),
});

const QaAnswerSchema = z.object({ criteria: z.array(CriterionSchema) });

export interface CriterionVerdict {
  criterion: string;
  verdict: Verdict;
  evidence: string;
}

export interface ReviewFinding {
  /** `F1`, `F2`…: how the builder names it when it contests it. */
  id: string;
  file: string;
  line: number;
  severity: Severity;
  why: string;
}

/** The reviewer's word on one explanation the evidence gives for something the checks found. */
export interface Ruling {
  id: string;
  accepted: boolean;
  reason: string;
}

export interface ReviewAnswer {
  verdicts: CriterionVerdict[];
  findings: ReviewFinding[];
  rulings: Ruling[];
}

export type Read<T> = { ok: true; answer: T } | { ok: false; problems: string[] };

/** The JSON object an agent's message holds: the last fenced block, else from its first brace to its last. */
function jsonIn(message: string): unknown {
  const fenced = [...message.matchAll(/```(?:json)?[ \t]*\n([\s\S]*?)\n[ \t]*```/g)].map((match) => match[1] ?? "");
  const open = message.indexOf("{");
  const bare = open === -1 ? [] : [message.slice(open, message.lastIndexOf("}") + 1)];
  for (const candidate of [...fenced.reverse(), ...bare]) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (typeof parsed === "object" && parsed !== null) return parsed;
    } catch {}
  }
  return undefined;
}

function parse<T>(schema: z.ZodType<T>, message: string): Read<T> {
  const found = jsonIn(message);
  if (found === undefined) return { ok: false, problems: ["The answer holds no JSON object."] };
  const parsed = schema.safeParse(found);
  if (parsed.success) return { ok: true, answer: parsed.data };
  return {
    ok: false,
    problems: parsed.error.issues.map((issue) => `${issue.path.join(".") || "The answer"}: ${issue.message}.`),
  };
}

/** Each of `wanted` exactly once, and nothing else. */
function coverage(what: string, given: readonly string[], wanted: readonly string[]): string[] {
  const missing = wanted.filter((id) => !given.includes(id));
  const unknown = given.filter((id) => !wanted.includes(id));
  const twice = given.filter((id, index) => given.indexOf(id) !== index);
  return [
    ...(missing.length > 0 ? [`It gives no ${what} for ${missing.join(", ")}.`] : []),
    ...(unknown.length > 0 ? [`It gives a ${what} for ${[...new Set(unknown)].join(", ")}, which isn't asked.`] : []),
    ...(twice.length > 0 ? [`It gives more than one ${what} for ${[...new Set(twice)].join(", ")}.`] : []),
  ];
}

function inOrder<T>(wanted: readonly string[], given: readonly T[], idOf: (each: T) => string): T[] {
  return wanted.flatMap((id) => given.filter((each) => idOf(each) === id));
}

/**
 * Reads a reviewer's answer. It has a verdict for each of `criteria` and a ruling for each of
 * `explanations`, by their IDs, or it is malformed.
 */
export function readReviewAnswer(
  message: string,
  criteria: readonly string[],
  explanations: readonly string[],
): Read<ReviewAnswer> {
  const parsed = parse(ReviewAnswerSchema, message);
  if (!parsed.ok) return parsed;
  const { answer } = parsed;
  const problems = [
    ...coverage(
      "verdict",
      answer.criteria.map((each) => each.id),
      criteria,
    ),
    ...coverage(
      "ruling",
      answer.explanations.map((each) => each.id),
      explanations,
    ),
  ];
  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    answer: {
      verdicts: inOrder(criteria, answer.criteria, (each) => each.id).map(({ id, verdict, evidence }) => ({
        criterion: id,
        verdict,
        evidence,
      })),
      findings: answer.findings.map((finding, index) => ({ id: `F${index + 1}`, ...finding })),
      rulings: inOrder(explanations, answer.explanations, (each) => each.id),
    },
  };
}

/** Reads a checker's answer: a verdict for each of `criteria`, by its ID. */
export function readQaAnswer(message: string, criteria: readonly string[]): Read<CriterionVerdict[]> {
  const parsed = parse(QaAnswerSchema, message);
  if (!parsed.ok) return parsed;
  const problems = coverage(
    "verdict",
    parsed.answer.criteria.map((each) => each.id),
    criteria,
  );
  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    answer: inOrder(criteria, parsed.answer.criteria, (each) => each.id).map(({ id, verdict, evidence }) => ({
      criterion: id,
      verdict,
      evidence,
    })),
  };
}

const allPass = (verdicts: readonly CriterionVerdict[]) => verdicts.every((each) => each.verdict === "passes");

/**
 * A review passes only when every criterion passes, no major finding is open and every explanation
 * is accepted: a test weakened for a reason the reviewer refuses fails the item (M2/BR-7).
 */
export function reviewResult(answer: ReviewAnswer): PassResult {
  const major = answer.findings.some((finding) => finding.severity === "major");
  const refused = answer.rulings.some((ruling) => !ruling.accepted);
  return allPass(answer.verdicts) && !major && !refused ? "passes" : "fails";
}

/**
 * A QA pass fails when a criterion fails as it is run. One it can't run, such as a criterion about
 * a document, is no failure: the review ruled on it, and the pull request says the two differ.
 */
export function qaResult(verdicts: readonly CriterionVerdict[]): PassResult {
  return verdicts.some((each) => each.verdict === "fails") ? "fails" : "passes";
}

export const VERDICT_WORDS: Record<Verdict, string> = { passes: "passes", fails: "fails", "cant-tell": "can't tell" };
