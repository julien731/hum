// `hum item <step>`: the steps of an item's run that are plain code (M2/TD-6). Each one reads where
// the item stands, does its part, records it and ends with the budget line.

import { openProject, type Project } from "../project/project.js";
import { checkItem, readGiven } from "../runs/check.js";
import { localRunEnv, type RunEnv } from "../runs/env.js";
import { blockItem, missingHooks, type StepResult, startItem } from "../runs/item.js";
import { DEFAULT_WAIT_MS, pushItem } from "../runs/push.js";
import { qaItem } from "../runs/qa.js";
import { readyItem } from "../runs/ready.js";
import { contestFinding, reviewItem } from "../runs/review.js";
import type { Command, Io } from "./io.js";
import { EXIT_USAGE } from "./main.js";
import { isItemId, readOptions } from "./options.js";

type Run = (project: Project, env: RunEnv) => Promise<StepResult>;

interface Step {
  name: string;
  usage: string;
  summary: string;
  /** Undefined when the arguments aren't the step's. */
  prepare(args: string[]): Run | undefined;
}

const unreadable = (message: string): StepResult => ({ ok: false, out: "", err: `${message}\n`, budget: undefined });

/** A step that takes the item's ID and nothing else. */
function plain(
  name: string,
  summary: string,
  run: (project: Project, env: RunEnv, id: string) => Promise<StepResult>,
): Step {
  return {
    name,
    usage: `hum item ${name} <ID>`,
    summary,
    prepare(args) {
      const [id, ...more] = args;
      if (!isItemId(id) || more.length > 0) return undefined;
      return (project, env) => run(project, env, id);
    },
  };
}

const STEPS: readonly Step[] = [
  {
    name: "start",
    usage: "hum item start <ID>",
    summary: "Start a ready item, or carry on with one that is started",
    prepare(args) {
      const [id, ...more] = args;
      if (!isItemId(id) || more.length > 0) return undefined;
      return (project, env) => startItem(project, env, id);
    },
  },
  {
    name: "check",
    usage: "hum item check <ID> [--evidence <file>]",
    summary: "Run the project's checks, the guard on tests and the comment check on the last commit",
    prepare(args) {
      const options = readOptions(args, ["evidence"]);
      const [id, ...more] = options?.positionals ?? [];
      if (!options || !isItemId(id) || more.length > 0) return undefined;
      return async (project, env) => {
        const given = readGiven(env, options.values.evidence);
        if (given !== undefined && "unreadable" in given) return unreadable(given.unreadable);
        return checkItem(project, env, id, given);
      };
    },
  },
  {
    name: "push",
    usage: "hum item push <ID> [--evidence <file>] [--wait <minutes>]",
    summary: "Push a commit whose checks passed, open or update the draft pull request, wait for CI",
    prepare(args) {
      const options = readOptions(args, ["evidence", "wait"]);
      const [id, ...more] = options?.positionals ?? [];
      const wait = options?.values.wait;
      const minutes = wait === undefined ? undefined : Number(wait);
      if (!options || !isItemId(id) || more.length > 0) return undefined;
      if (minutes !== undefined && !(wait?.trim() !== "" && Number.isFinite(minutes) && minutes >= 0)) return undefined;
      return async (project, env) => {
        const given = readGiven(env, options.values.evidence);
        if (given !== undefined && "unreadable" in given) return unreadable(given.unreadable);
        const waitMs = minutes === undefined ? DEFAULT_WAIT_MS : minutes * 60_000;
        return pushItem(project, env, id, { evidence: given, waitMs });
      };
    },
  },
  plain("review", "Have the commit CI passed on reviewed, by another family of models when one is there", reviewItem),
  {
    name: "contest",
    usage: 'hum item contest <ID> --finding <F1> --reason "<why>"',
    summary: "Answer a major finding of the last review with a reason instead of a fix",
    prepare(args) {
      const options = readOptions(args, ["finding", "reason"]);
      const [id, ...more] = options?.positionals ?? [];
      const finding = options?.values.finding?.trim();
      const reason = options?.values.reason?.trim();
      if (!isItemId(id) || more.length > 0 || !finding || !reason) return undefined;
      return (project, env) => contestFinding(project, env, id, { finding, reason });
    },
  },
  plain("qa", "Run the QA pass: check each acceptance criterion by running the result", qaItem),
  plain("ready", "Hand the pull request to a person, once the review and the QA pass have passed", readyItem),
  {
    name: "block",
    usage: 'hum item block <ID> --reason "<why>" [--question "<what to ask>"]',
    summary: "Stop an item and ask a person",
    prepare(args) {
      const options = readOptions(args, ["reason", "question"]);
      const [id, ...more] = options?.positionals ?? [];
      const reason = options?.values.reason?.trim();
      const question = options?.values.question?.trim();
      if (!isItemId(id) || more.length > 0 || !reason || question === "") return undefined;
      return (project, env) => blockItem(project, env, id, { reason, question });
    },
  },
];

const width = Math.max(...STEPS.map((step) => step.usage.length));
const USAGE = ["Usage:", ...STEPS.map((step) => `  ${step.usage.padEnd(width)}  ${step.summary}`), ""].join("\n");

/** Prints what a step has to say, the budget line last, and gives the exit code. */
function finish({ ok, out, err, budget }: StepResult, io: Io): number {
  io.out(out);
  io.err(err);
  if (budget !== undefined) io.out(`${out === "" ? "" : "\n"}${budget}\n`);
  return ok ? 0 : 1;
}

export function makeItemCommand(env: RunEnv): Command {
  return {
    name: "item",
    summary: "Run a step of a work item: start, check, push, review, contest, qa, ready, block",
    async run(args, io) {
      const [name, ...rest] = args;
      const step = STEPS.find((candidate) => candidate.name === name);
      const run = step?.prepare(rest);
      if (!step || !run) {
        io.err(step ? `Usage: ${step.usage}\n` : USAGE);
        return EXIT_USAGE;
      }
      const warning = missingHooks(env);
      if (warning !== undefined) io.err(`${warning}\n`);
      const opened = await openProject(env);
      if (!opened.ok) {
        io.err(opened.message);
        return 1;
      }
      return finish(await run(opened.project, env), io);
    },
  };
}

export const itemCommand = makeItemCommand(localRunEnv());
