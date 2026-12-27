// What each agent tool prints at the end of a headless run, read into one shape (M2/TD-11). Only the
// standard output is JSON, and no two tools agree on where the answer, the totals or an error are.

import type { AgentTool } from "../model/roles.js";
import { TOOL_COMMANDS } from "./commands.js";
import type { Tokens } from "./launcher.js";

/** What a tool said it used. A cost it didn't report is left out: not measured, which isn't zero. */
export interface Reported {
  tokens?: Tokens;
  costUsd?: number;
}

export type ParsedRun = ({ outcome: "completed"; text: string } | { outcome: "failed"; error: string }) & Reported;

/** What an output holds, before the exit code has its say. */
interface Reading extends Reported {
  text?: string;
  error?: string;
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const objectIn = (value: unknown): Json => (isObject(value) ? value : {});

function parseJson(text: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The JSON lines of an output. A line that isn't one, such as a notice, is skipped. */
function events(stdout: string): Json[] {
  return stdout.split("\n").flatMap((line) => {
    const event = parseJson(line.trim());
    return event ? [event] : [];
  });
}

const count = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
const amount = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
const words = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);

const EXTRA = ["reasoning", "cacheRead", "cacheWrite"] as const;

/** Undefined unless the tool gave both what went in and what came out. */
function tokensOf(given: Record<keyof Tokens, unknown>): Tokens | undefined {
  const input = count(given.input);
  const output = count(given.output);
  if (input === undefined || output === undefined) return undefined;
  const tokens: Tokens = { input, output };
  for (const key of EXTRA) {
    const value = count(given[key]);
    if (value !== undefined) tokens[key] = value;
  }
  return tokens;
}

function addTokens(sum: Tokens | undefined, more: Tokens | undefined): Tokens | undefined {
  if (sum === undefined || more === undefined) return sum ?? more;
  const total: Tokens = { input: sum.input + more.input, output: sum.output + more.output };
  for (const key of EXTRA) {
    if (sum[key] !== undefined || more[key] !== undefined) total[key] = (sum[key] ?? 0) + (more[key] ?? 0);
  }
  return total;
}

function reported(tokens: Tokens | undefined, costUsd: number | undefined): Reported {
  return { ...(tokens === undefined ? {} : { tokens }), ...(costUsd === undefined ? {} : { costUsd }) };
}

/** One object, which `stream-json` prints as its last line. */
function readClaudeCode(stdout: string): Reading {
  const whole = parseJson(stdout.trim());
  const result = [...events(stdout), ...(whole ? [whole] : [])].findLast((event) => event.type === "result");
  if (!result) return {};
  const usage = objectIn(result.usage);
  const tokens = tokensOf({
    input: usage.input_tokens,
    output: usage.output_tokens,
    reasoning: undefined,
    cacheRead: usage.cache_read_input_tokens,
    cacheWrite: usage.cache_creation_input_tokens,
  });
  const reading: Reading = reported(tokens, amount(result.total_cost_usd));
  // A failed call to the model still says `subtype: "success"`.
  if (result.is_error === true) {
    const listed = Array.isArray(result.errors) ? result.errors.flatMap((each) => words(each) ?? []) : [];
    reading.error = words(result.result) ?? words(listed.join(" ")) ?? `It ended with ${String(result.subtype)}.`;
  } else if (typeof result.result === "string") {
    reading.text = result.result;
  }
  return reading;
}

function codexTokens(usage: Json): Tokens | undefined {
  return tokensOf({
    input: usage.input_tokens,
    output: usage.output_tokens,
    reasoning: usage.reasoning_output_tokens,
    cacheRead: usage.cached_input_tokens,
    cacheWrite: usage.cache_write_input_tokens,
  });
}

function readCodex(stdout: string): Reading {
  const reading: Reading = {};
  let tokens: Tokens | undefined;
  for (const event of events(stdout)) {
    const item = objectIn(event.item);
    if (event.type === "item.completed" && item.type === "agent_message" && typeof item.text === "string") {
      reading.text = item.text;
    } else if (event.type === "turn.completed") {
      tokens = addTokens(tokens, codexTokens(objectIn(event.usage)));
    } else if (event.type === "turn.failed" || event.type === "error") {
      reading.error =
        words(objectIn(event.error).message) ?? words(event.message) ?? reading.error ?? "The turn failed.";
    }
  }
  return { ...reading, ...reported(tokens, undefined) };
}

function openCodeTokens(part: Json): Tokens | undefined {
  const tokens = objectIn(part.tokens);
  const cache = objectIn(tokens.cache);
  return tokensOf({
    input: tokens.input,
    output: tokens.output,
    reasoning: tokens.reasoning,
    cacheRead: cache.read,
    cacheWrite: cache.write,
  });
}

/** OpenCode has no total: each step reports its own tokens and cost. */
function readOpenCode(stdout: string): Reading {
  const reading: Reading = {};
  let tokens: Tokens | undefined;
  let costUsd: number | undefined;
  // What the agent says before a tool call isn't its answer: only the last step's text is.
  let step: string[] = [];
  let last: string[] | undefined;
  for (const event of events(stdout)) {
    const part = objectIn(event.part);
    if (event.type === "text" && typeof part.text === "string") {
      step.push(part.text);
    } else if (event.type === "step_finish") {
      tokens = addTokens(tokens, openCodeTokens(part));
      const cost = amount(part.cost);
      if (cost !== undefined) costUsd = (costUsd ?? 0) + cost;
      last = step;
      step = [];
    } else if (event.type === "error") {
      reading.error = words(objectIn(event.error).message) ?? words(event.message) ?? "OpenCode reported an error.";
    }
  }
  const answer = step.length > 0 ? step : last;
  if (answer !== undefined) reading.text = answer.join("");
  return { ...reading, ...reported(tokens, costUsd) };
}

const READERS: Record<AgentTool, (stdout: string) => Reading> = {
  "claude-code": readClaudeCode,
  codex: readCodex,
  opencode: readOpenCode,
};

/** How much of the standard error is shown when a tool failed and its JSON didn't say why. */
const SHOWN_LINES = 10;

function unexplained(tool: AgentTool, exitCode: number | null, stderr: string): string {
  const how = exitCode === null ? "was stopped by a signal" : `ended with exit code ${exitCode}`;
  const said = stderr.trim().split("\n").slice(-SHOWN_LINES).join("\n").trim();
  return said === ""
    ? `\`${TOOL_COMMANDS[tool]}\` ${how} and didn't say why.`
    : `\`${TOOL_COMMANDS[tool]}\` ${how}:\n${said}`;
}

/**
 * A run that ended by itself. The exit code is read first: a tool can exit with an error and still
 * print an answer, and that answer is never taken for a result.
 */
export function parseRun(tool: AgentTool, exitCode: number | null, stdout: string, stderr = ""): ParsedRun {
  const { text, error, ...used } = READERS[tool](stdout);
  if (exitCode !== 0 || error !== undefined) {
    return { outcome: "failed", error: error ?? unexplained(tool, exitCode, stderr), ...used };
  }
  if (text === undefined) {
    return { outcome: "failed", error: `\`${TOOL_COMMANDS[tool]}\` ended without an answer Hum can read.`, ...used };
  }
  return { outcome: "completed", text, ...used };
}

/** What a run that was stopped had reported by then. Mostly nothing: the totals come at the end. */
export function reportedSoFar(tool: AgentTool, stdout: string): Reported {
  const { tokens, costUsd } = READERS[tool](stdout);
  return reported(tokens, costUsd);
}
