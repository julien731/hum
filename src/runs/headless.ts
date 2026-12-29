// What the review and the QA pass share: where they may run, and how a run with nobody in the
// session is asked, asked again and recorded (M2/TD-11).

import type { Launched } from "../agents/launcher.js";
import type { RunItem, RunRecord } from "../model/records.js";
import { reformatPrompt } from "../review/prompt.js";
import type { Read } from "../review/result.js";
import { type Agent, toolName } from "../review/reviewer.js";
import type { CurrentPullRequest } from "../scheduler/read.js";
import { allowanceOf, exhausted, usageOf } from "./budget.js";
import { headOf, short } from "./check.js";
import { budgetOf, type OpenItem, refusal, reread, type StepResult, save, stopOnLimit } from "./item.js";
import { withHeadlessStep } from "./record.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Writing an answer again reads no file and runs nothing. */
const REFORMAT_MS = 5 * MINUTE;

/** `limit` is set when the item's time or spending ran out, which is why nothing more was tried. */
export type Refused = { ok: false; message: string; limit?: "time" | "spending" };
const no = (message: string): Refused => ({ ok: false, message });

/**
 * Where a review and a QA pass may run: on the commit the item's pull request holds, once CI has
 * passed on it, with every tracked file as that commit has it. Both read the checkout, so a file
 * edited since would be judged in place of the one pushed.
 */
export function placed(open: OpenItem, item: RunItem): { ok: true; head: string; pull: CurrentPullRequest } | Refused {
  const { id } = open.item;
  const at = headOf(open);
  if (!at.ok) return at;
  const { head } = at;
  const push = `Run \`hum item push ${id}\` first.`;
  const pull = open.work.pullRequests.get(id);
  if (pull === undefined) return no(`${id} has no pull request yet. ${push}`);
  if (pull.commit !== head) {
    return no(
      `This checkout is on ${short(head)}, and ${id}'s pull request #${pull.number} holds ${short(pull.commit)}. ${push}`,
    );
  }
  if (item.ci?.commit !== head || item.ci.result === "failing") {
    return no(`CI hasn't passed on ${short(head)}, the commit this checkout is on. ${push}`);
  }
  const modified = open.env.workspace().modified();
  if (modified.length > 0) {
    return no(
      [
        "These files have changes that aren't committed:",
        ...modified.map((path) => `  ${path}`),
        `Commit them and push, or put them back: what is judged is ${short(head)} as it was pushed.`,
      ].join("\n"),
    );
  }
  return { ok: true, head, pull };
}

export interface Question<T> {
  /** The name of the step in the run record. */
  step: string;
  agent: Agent;
  prompt: string;
  write: boolean;
  /** How long the run may take, and the setting that says so. */
  minutes: number;
  setting: string;
  /** The shape the answer has, shown again when it has to be asked once more. */
  shape: string;
  read(message: string): Read<T>;
  /** Asked once the run has ended: why its answer can't be used, whatever it says. */
  spoiled?(): string | undefined;
}

export interface Asked<T> {
  /**
   * The run as the control room holds it once the question has ended, and its item with the steps the
   * question took, to record whether or not it was answered.
   */
  open: OpenItem;
  run: RunRecord;
  item: RunItem;
  /** The steps the question took. The control room holds them only once the step has saved. */
  taken: RunItem["steps"];
  outcome: { ok: true; answer: T } | Refused;
}

function ended(launched: Exclude<Launched, { outcome: "completed" }>, question: Question<unknown>): string {
  if (launched.outcome === "failed") return `${toolName(question.agent.tool)} failed: ${launched.error}`;
  return `${toolName(question.agent.tool)} was stopped after ${Math.round(launched.durationMs / MINUTE)} minutes: a run gets ${question.minutes} (\`${question.setting}\` in hum/config.yaml), and no more than the run time the item has left.`;
}

/**
 * Runs the agent and reads its answer. One that can't be read is asked for once more, with the
 * answer itself and what is wrong with it, then given up on.
 */
export async function ask<T>(
  open: OpenItem,
  started: { run: RunRecord; item: RunItem },
  question: Question<T>,
): Promise<Asked<T>> {
  const { item, outcome } = await answer(open, started.item, question);
  const taken = item.steps.slice(started.item.steps.length);
  return latest({ open, run: started.run, item, taken, outcome });
}

/**
 * A question that isn't saved yet, on the run as the control room holds it now. A step reads the run
 * again right before it writes, since another step may have written while it waited on the agent or
 * on the code host.
 */
export async function latest<T>(asked: Asked<T>): Promise<Asked<T>> {
  // A control room that can't be read just now is no reason to lose what the run took.
  const now = await reread(asked.open).catch(() => undefined);
  if (now === undefined) return asked;
  const steps = [...now.item.steps, ...asked.taken];
  return { ...asked, open: now.open, run: now.run, item: { ...now.item, steps } };
}

async function answer<T>(
  open: OpenItem,
  start: RunItem,
  question: Question<T>,
): Promise<Pick<Asked<T>, "item" | "outcome">> {
  const { env, project } = open;
  const { agent } = question;
  const run = async (item: RunItem, prompt: string, write: boolean, limitMs: number) => {
    const from = env.now();
    const left = allowanceOf(item, project.config.limits).hours * HOUR - usageOf(item, from).elapsedMs;
    const launched = await env.launcher().run({
      tool: agent.tool,
      model: agent.model,
      cwd: env.cwd(),
      prompt,
      write,
      timeoutMs: Math.max(1000, Math.min(limitMs, left)),
    });
    return { launched, item: withHeadlessStep(item, question.step, agent, from, launched) };
  };

  const first = await run(start, question.prompt, question.write, question.minutes * MINUTE);
  const spoiled = question.spoiled?.();
  if (spoiled !== undefined) return { item: first.item, outcome: no(spoiled) };
  if (first.launched.outcome !== "completed") return { item: first.item, outcome: no(ended(first.launched, question)) };
  const read = question.read(first.launched.text);
  if (read.ok) return { item: first.item, outcome: read };

  const spent = exhausted(usageOf(first.item, env.now()), allowanceOf(first.item, project.config.limits));
  if (spent !== undefined) {
    const unread = [
      `${toolName(agent.tool)}'s answer couldn't be read, and it isn't asked for again, since the run reached a limit of the item:`,
      ...read.problems.map((problem) => `  ${problem}`),
    ];
    return { item: first.item, outcome: { ...no(unread.join("\n")), limit: spent } };
  }
  const second = await run(
    first.item,
    reformatPrompt(question.shape, first.launched.text, read.problems),
    false,
    REFORMAT_MS,
  );
  if (second.launched.outcome !== "completed") {
    return { item: second.item, outcome: no(ended(second.launched, question)) };
  }
  const again = question.read(second.launched.text);
  if (again.ok) return { item: second.item, outcome: again };
  const problems = again.problems.map((problem) => `  ${problem}`);
  return {
    item: second.item,
    outcome: no([`${toolName(agent.tool)}'s answer couldn't be read, asked twice:`, ...problems].join("\n")),
  };
}

/**
 * Records the steps of a question that gave no answer, and refuses with `message`. One given up on
 * at a limit blocks the item there, with `message` as what the step found.
 */
export async function unanswered(
  asked: Asked<unknown>,
  limit: Refused["limit"],
  message: string,
  now: Date,
): Promise<StepResult> {
  if (limit !== undefined) return stopOnLimit(asked.open, asked.run, asked.item, limit, now, `${message}\n`);
  await save(asked.open, asked.run, asked.item);
  return refusal(message, budgetOf(asked.open, asked.item, now));
}

/** Who did a step, for a person to read. */
export function by(agent: Agent): string {
  return `${toolName(agent.tool)} with ${agent.model} (${agent.role} role)`;
}
