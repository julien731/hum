import { localProjectEnv, openProject, type ProjectEnv } from "../project/project.js";
import { type Next, readNext } from "../scheduler/read.js";
import type { BlockedReason, ScheduledItem, Waiting } from "../scheduler/schedule.js";
import type { Command } from "./io.js";
import { EXIT_USAGE } from "./main.js";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function list(words: readonly string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

const STATE_WORDS = { running: "running", "in-review": "in review", blocked: "blocked" } as const;

/** A question as one line: people write several, and the first says what is asked. */
function oneLine(text: string): string {
  const [first = ""] = text.trim().split("\n");
  return first.length > 160 ? `${first.slice(0, 159)}…` : first;
}

function reason(reason: BlockedReason): string {
  switch (reason.kind) {
    case "dependency":
      return `waits on ${list(reason.items)}: ${reason.items.length === 1 ? "its pull request isn't" : "their pull requests aren't"} merged`;
    case "blocked":
      return `blocked by ${reason.by}${reason.reason === undefined ? ", with no reason given" : `: ${oneLine(reason.reason)}`}`;
    case "hold":
      return `held by ${reason.by}${reason.on === "feature" ? ", with its whole feature" : ""}`;
    case "collision": {
      const state = STATE_WORDS[reason.state as keyof typeof STATE_WORDS] ?? reason.state;
      const areas = reason.on.every((overlap) => overlap.kind === "area");
      const what = `${areas ? (reason.on.length === 1 ? "the area " : "the areas ") : ""}${list(reason.on.map((overlap) => overlap.name))}`;
      return `collides with ${reason.with}, which is ${state}, on ${what}`;
    }
  }
}

function waitingLine(waiting: Waiting): string {
  const unblocks = `unblocks ${count(waiting.unblocks, "item")}`;
  switch (waiting.kind) {
    case "pull-request":
      return `  Review and merge #${waiting.number}: ${waiting.item} ${waiting.title} (${unblocks})`;
    case "question":
      return `  Answer the question on ${waiting.item} (${unblocks}): ${oneLine(waiting.question)}`;
    case "open-question":
      return `  Answer ${waiting.id} in hum/specs/${waiting.feature}/spec.md: ${oneLine(waiting.question)}`;
  }
}

export function renderNext(next: Next): string {
  const lines: string[] = [];
  const width = Math.max(0, ...next.items.map((item) => item.id.length));
  const named = (item: ScheduledItem) => `${item.id.padEnd(width)}  ${item.title}`;
  const unblocks = (n: number) => `unblocks ${count(n, "item")}`;
  const group = (title: string, body: string[]) => lines.push("", title, ...(body.length > 0 ? body : ["  nothing"]));

  const states = (["accepted", "running", "in-review"] as const)
    .map((state) => ({ state, n: next.items.filter((item) => item.state === state).length }))
    .filter(({ n }) => n > 0)
    .map(({ state, n }) => `${n} ${state === "in-review" ? "in review" : state}`);
  const total = `${count(next.items.length, "item")} in ${count(next.plans, "approved plan")}`;
  lines.push(states.length > 0 ? `${total}: ${list(states)}.` : `${total}.`);

  group(
    "Ready now",
    next.ready.map(
      (item) => `  ${named(item)} (${unblocks(item.unblocks)}; areas: ${item.areas.join(", ") || "none"})`,
    ),
  );

  const together = next.together.map((item) => item.id);
  const apart = next.ready.filter((item) => !together.includes(item.id)).map((item) => item.id);
  group("Safe to run together", [
    ...(together.length > 0 ? [`  ${together.join(", ")}`] : []),
    ...next.together.flatMap((item) =>
      item.shares.map(
        ({ with: other, paths }) =>
          `  ${item.id} and ${other} both change ${list(paths)}, which an add-only rule allows: keep both sides on a conflict.`,
      ),
    ),
    ...(apart.length > 0
      ? [`  Not with them: ${list(apart)}, which would change the same files or areas as one of them.`]
      : []),
  ]);

  group("Waiting on you", next.waiting.map(waitingLine));

  group(
    "Blocked",
    next.blocked.flatMap((item) => [
      `  ${named(item)}`,
      ...item.reasons.map((each) => `  ${" ".repeat(width)}  ${reason(each)}`),
    ]),
  );

  if (next.leftOut.length > 0) {
    lines.push("", "Plans left out", ...next.leftOut.map((plan) => `  ${plan.feature}: ${plan.reason}`));
  }
  const { records, labels, comments, pullRequests } = next.ignored;
  const ignored = [
    ...(records > 0 ? [count(records, "record")] : []),
    ...(labels > 0 ? [count(labels, "label")] : []),
    ...(comments > 0 ? [count(comments, "comment")] : []),
    ...(pullRequests > 0 ? [count(pullRequests, "pull request")] : []),
  ];
  if (ignored.length > 0) lines.push("", `Ignored: ${list(ignored)} from people this project doesn't trust.`);
  return `${lines.join("\n")}\n`;
}

export function makeNextCommand(env: ProjectEnv): Command {
  return {
    name: "next",
    summary: "Show what is ready, what can run together, what waits on you and what is blocked",
    async run(args, io) {
      if (args.some((arg) => arg !== "--json")) {
        io.err("Usage: hum next [--json]\n");
        return EXIT_USAGE;
      }
      const opened = await openProject(env);
      if (!opened.ok) {
        io.err(opened.message);
        return 1;
      }
      const next = await readNext(opened.project);
      if (args.includes("--json")) io.out(`${JSON.stringify(next, null, 2)}\n`);
      else if (next.plans === 0 && next.leftOut.length === 0) io.out("There is no plan under hum/specs/.\n");
      else io.out(renderNext(next));
      return 0;
    },
  };
}

export const nextCommand = makeNextCommand(localProjectEnv());
