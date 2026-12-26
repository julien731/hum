// Syncing a plan opens, changes and closes work, so the copies on disk of the plan and of its spec must
// both be the approved ones: see `approvalOfCopy`.

import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { currentPullRequest, readItemPullRequests } from "../code-host/items.js";
import { type SyncAction, type SyncResult, syncPlan } from "../control-room/sync.js";
import { type Diagnostic, formatDiagnostic } from "../formats/diagnostics.js";
import { parsePlan } from "../formats/plan.js";
import { validatePath } from "../formats/project.js";
import { parseSpec } from "../formats/spec.js";
import type { DocumentStatus, Plan, Spec } from "../model/documents.js";
import { approvalCheck, planFiles } from "../project/plans.js";
import { localProjectEnv, openProject, type Project, type ProjectEnv, readSettings } from "../project/project.js";
import { trustPolicy } from "../trust/trust.js";
import type { Command, Io } from "./io.js";
import { EXIT_USAGE } from "./main.js";

const UNAPPROVED = "Hum syncs what was merged: a spec and its plan are approved by the pull request that merges them.";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function list(words: readonly string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

const VERBS: Record<SyncAction, { done: string; todo: string }> = {
  created: { done: "created", todo: "create" },
  updated: { done: "updated", todo: "update" },
  restored: { done: "restored", todo: "restore" },
  closed: { done: "closed", todo: "close" },
};
const ACTIONS = Object.keys(VERBS) as SyncAction[];

/**
 * The plans to sync: the one named, as a plan.md or its folder, or every plan under hum/specs/.
 * Undefined when the one named isn't a plan of this project: a plan kept anywhere else, a test
 * fixture for example, must not reach the project's control room.
 */
function findPlans(root: string, target: string | undefined): string[] | undefined {
  const specs = join(root, "hum/specs");
  if (target !== undefined) {
    let file = resolve(root, target);
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "plan.md");
    const ours = basename(file) === "plan.md" && dirname(dirname(file)) === specs;
    return ours && existsSync(file) ? [file] : undefined;
  }
  return planFiles(root);
}

function report(feature: string, result: SyncResult, dryRun: boolean): string[] {
  const { changes, ignored } = result;
  const lines: string[] = [];
  if (changes.length === 0) lines.push(`${feature}: no changes`);
  else lines.push(`${feature}: ${count(changes.length, "change")}${dryRun ? " to make" : ""}`);
  const verb = (action: SyncAction) => (dryRun ? VERBS[action].todo : VERBS[action].done);
  const width = Math.max(...ACTIONS.map((action) => verb(action).length), "ignored".length);
  for (const change of changes) {
    const what = change.what.length > 0 ? ` (${list(change.what)})` : "";
    lines.push(`  ${verb(change.action).padEnd(width)}  ${change.kind} ${change.id}${what}`);
  }
  const left = [
    ...(ignored.records > 0 ? [count(ignored.records, "record")] : []),
    ...(ignored.labels > 0 ? [count(ignored.labels, "label")] : []),
    ...(ignored.comments > 0 ? [count(ignored.comments, "comment")] : []),
  ];
  if (left.length > 0) {
    lines.push(`  ${"ignored".padEnd(width)}  ${list(left)} from people this project doesn't trust`);
  }
  return lines;
}

interface Options {
  target: string | undefined;
  dryRun: boolean;
}

/** Undefined when the arguments aren't ones the command takes. */
function parseArgs(args: readonly string[]): Options | undefined {
  const flags = args.filter((arg) => arg.startsWith("-"));
  const targets = args.filter((arg) => !arg.startsWith("-"));
  if (targets.length > 1 || flags.some((flag) => flag !== "--dry-run")) return undefined;
  return { target: targets[0], dryRun: flags.includes("--dry-run") };
}

/** The problems of the settings, then of each plan and its spec. */
function problemsOnDisk(root: string, files: readonly string[]): Diagnostic[] {
  return [
    ...readSettings(root).diagnostics,
    ...files.flatMap((file) => validatePath(relative(root, file), root).diagnostics),
  ];
}

interface PlanOnDisk {
  /** The plan's file, from the project's root. */
  shown: string;
  feature: string;
  spec: Spec;
  plan: Plan;
  /** The spec and the plan, as the approval check takes them. */
  documents: Array<{ file: string; text: string; status: DocumentStatus | undefined }>;
}

/** Reads a plan that passed validation, with its spec. */
function readPlan(root: string, file: string): PlanOnDisk {
  const folder = dirname(file);
  const feature = basename(folder);
  const specFile = join(folder, "spec.md");
  const shown = relative(root, file);
  const specText = readFileSync(specFile, "utf8");
  const planText = readFileSync(file, "utf8");
  const spec = parseSpec(specText, relative(root, specFile), feature).value;
  const plan = parsePlan(planText, shown, feature).value;
  if (!spec || !plan) throw new Error(`${shown} passed validation but couldn't be read.`);
  const documents = [
    { file: specFile, text: specText, status: spec.status },
    { file, text: planText, status: plan.status },
  ];
  return { shown, feature, spec, plan, documents };
}

async function acceptedItems({ codeHost, room, config }: Project): Promise<Set<string>> {
  const pulls = await readItemPullRequests(codeHost, trustPolicy(room, config.trustedPeople));
  return new Set(
    [...pulls.byItem].filter(([, own]) => currentPullRequest(own)?.state === "merged").map(([item]) => item),
  );
}

interface Outcome {
  synced: number;
  totals: Map<SyncAction, number>;
  unapproved: Array<{ feature: string; refused: string }>;
}

/** Syncs the plans whose documents are the approved ones, and reports each as soon as it is done. */
async function syncApproved(project: Project, plans: readonly PlanOnDisk[], dryRun: boolean, io: Io): Promise<Outcome> {
  const { trustedPeople } = project.config;
  const refusal = approvalCheck(project);
  const accepted = await acceptedItems(project);
  const outcome: Outcome = { synced: 0, totals: new Map(), unapproved: [] };
  for (const { feature, spec, plan, documents } of plans) {
    let refused: string | undefined;
    for (const document of documents) refused ??= await refusal(document);
    if (refused !== undefined) {
      outcome.unapproved.push({ feature, refused });
      continue;
    }
    const result = await syncPlan(project.room, { spec, plan, trustedPeople, accepted, dryRun });
    for (const line of report(feature, result, dryRun)) io.out(`${line}\n`);
    for (const { action } of result.changes) outcome.totals.set(action, (outcome.totals.get(action) ?? 0) + 1);
    outcome.synced++;
  }
  return outcome;
}

function summary({ synced, totals }: Outcome, repository: string, dryRun: boolean): string {
  const tally = ACTIONS.filter((action) => totals.has(action)).map(
    (action) => `${totals.get(action)} ${dryRun ? `to ${VERBS[action].todo}` : VERBS[action].done}`,
  );
  const changes = tally.length > 0 ? list(tally) : "nothing to change";
  const plans = count(synced, "plan");
  const where = `${repository} on GitHub`;
  return dryRun
    ? `Dry run of ${plans} against ${where}: ${changes}. Nothing was changed.`
    : `Synced ${plans} to ${where}: ${changes}.`;
}

/** Syncs plans that were read from disk without a problem. Resolves to the exit code. */
async function syncFromDisk(env: ProjectEnv, plans: readonly PlanOnDisk[], options: Options, io: Io): Promise<number> {
  const named = options.target !== undefined;
  // A draft's items may still change, go or be renumbered: M1/BR-7 only keeps an item's ID for
  // good once its plan is approved.
  const drafts = plans.filter(({ plan }) => plan.status !== "approved");
  const [draft] = drafts;
  if (named && draft) {
    io.err(`${draft.shown} is a draft. Hum syncs a plan once it's approved: merge it with \`status: approved\`.\n`);
    return 1;
  }

  const opened = await openProject(env);
  if (!opened.ok) {
    io.err(opened.message);
    return 1;
  }
  const { project } = opened;
  const candidates = plans.filter(({ plan }) => plan.status === "approved");
  const outcome = await syncApproved(project, candidates, options.dryRun, io);
  const { unapproved } = outcome;
  const [first] = unapproved;
  if (named && first) {
    io.err(`${first.refused}. ${UNAPPROVED}\n`);
    return 1;
  }

  for (const { feature } of drafts) io.out(`${feature}: skipped, the plan is a draft\n`);
  for (const { feature, refused } of unapproved) io.out(`${feature}: skipped, ${refused}\n`);
  if (first) io.out(`${UNAPPROVED}\n`);
  io.out(`\n${summary(outcome, project.controlRoom.repository, options.dryRun)}\n`);
  return 0;
}

/** Finds the plans and checks them on disk, then syncs them. Resolves to the exit code. */
async function sync(env: ProjectEnv, options: Options, io: Io): Promise<number> {
  const { target } = options;
  const root = env.cwd();
  if (target === undefined && !existsSync(join(root, "hum"))) {
    io.err("There is no hum/ folder here. Run this from your project's root.\n");
    return EXIT_USAGE;
  }
  const files = findPlans(root, target);
  if (!files) {
    io.err(`${target} isn't one of this project's plans. Pass a hum/specs/<feature>/plan.md, or its folder.\n`);
    return EXIT_USAGE;
  }
  if (files.length === 0) {
    io.out("There is no plan under hum/specs/ to sync.\n");
    return 0;
  }

  // Everything that can be checked on disk is checked before the project is opened.
  const problems = problemsOnDisk(root, files);
  if (problems.length > 0) {
    for (const problem of problems) io.out(`${formatDiagnostic(problem)}\n`);
    io.out(`\nFix ${problems.length === 1 ? "this problem" : "these problems"} first. Nothing was synced.\n`);
    return 1;
  }
  const plans = files.map((file) => readPlan(root, file));
  return syncFromDisk(env, plans, options, io);
}

export function makeSyncCommand(env: ProjectEnv): Command {
  return {
    name: "sync",
    summary: "Push approved plans to the control room (default: every plan under hum/)",
    async run(args, io) {
      const options = parseArgs(args);
      if (!options) {
        io.err("Usage: hum sync [plan] [--dry-run]\n");
        return EXIT_USAGE;
      }
      return sync(env, options, io);
    },
  };
}

export const syncCommand = makeSyncCommand(localProjectEnv());
