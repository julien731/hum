// `hum item <step>`: the steps of an item's run that are plain code (M2/TD-6). Each one reads where
// the item stands, does its part, records it and ends with the budget line.

import { openProject, type Project } from "../project/project.js";
import { localRunEnv, type RunEnv } from "../runs/env.js";
import { blockItem, missingHooks, type StepResult, startItem } from "../runs/item.js";
import type { Command } from "./io.js";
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

export function makeItemCommand(env: RunEnv): Command {
  return {
    name: "item",
    summary: "Run a step of a work item: start, block",
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: scores above the limit of 15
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
      const result = await run(opened.project, env);
      io.out(result.out);
      io.err(result.err);
      if (result.budget !== undefined) io.out(`${result.out === "" ? "" : "\n"}${result.budget}\n`);
      return result.ok ? 0 : 1;
    },
  };
}

export const itemCommand = makeItemCommand(localRunEnv());
