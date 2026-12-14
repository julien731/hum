// `hum sync [plan] [--dry-run]` (plan M1-4, AC-5): pushes approved plans to the project's control
// room. The syncing itself is src/control-room/sync.ts; this file finds the plans, checks them,
// opens the project through src/project/, and says what changed.
//
// A plan is synced only when it is approved (spec OQ-1): the copy on disk must be, word for word,
// what the default branch holds, and that version must have arrived through a pull request merged
// by a trusted person. Its spec too. A plan edited on a branch still says `approved`, and syncing
// it would open, change or close work that nobody reviewed. Like hum/config.yaml, the copy on the
// default branch is read from the repository the checkout's `origin` names, which is where the
// plan is merged, whatever repository holds the control room.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { type SyncAction, type SyncResult, syncPlan } from "../control-room/sync.js";
import { type Diagnostic, formatDiagnostic } from "../formats/diagnostics.js";
import { parsePlan } from "../formats/plan.js";
import { validatePath } from "../formats/project.js";
import { parseSpec } from "../formats/spec.js";
import { approvalOfCopy } from "../model/approval.js";
import type { DocumentStatus } from "../model/documents.js";
import { localProjectEnv, openProject, type ProjectEnv, readSettings } from "../project/project.js";
import { trustPolicy } from "../trust/trust.js";
import type { Command } from "./io.js";
import { EXIT_USAGE } from "./main.js";

const UNAPPROVED = "Hum syncs what was merged: a spec and its plan are approved by the pull request that merges them.";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function list(words: readonly string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** Each action as it is said once done, and before it's done on a dry run. */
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
  if (!existsSync(specs)) return [];
  return readdirSync(specs, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(specs, entry.name, "plan.md"))
    .filter((file) => existsSync(file))
    .sort();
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

export function makeSyncCommand(env: ProjectEnv): Command {
  return {
    name: "sync",
    summary: "Push approved plans to the control room (default: every plan under hum/)",
    async run(args, io) {
      const flags = args.filter((arg) => arg.startsWith("-"));
      const targets = args.filter((arg) => !arg.startsWith("-"));
      if (targets.length > 1 || flags.some((flag) => flag !== "--dry-run")) {
        io.err("Usage: hum sync [plan] [--dry-run]\n");
        return EXIT_USAGE;
      }
      const dryRun = flags.includes("--dry-run");
      const [target] = targets;
      const root = env.cwd();
      const shown = (file: string) => relative(root, file);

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
      const diagnostics: Diagnostic[] = [...readSettings(root).diagnostics];
      for (const file of files) diagnostics.push(...validatePath(shown(file), root).diagnostics);
      if (diagnostics.length > 0) {
        for (const diagnostic of diagnostics) io.out(`${formatDiagnostic(diagnostic)}\n`);
        io.out(`\nFix ${diagnostics.length === 1 ? "this problem" : "these problems"} first. Nothing was synced.\n`);
        return 1;
      }

      const candidates = [];
      const drafts: string[] = [];
      for (const file of files) {
        const folder = dirname(file);
        const feature = basename(folder);
        const specFile = join(folder, "spec.md");
        const specText = readFileSync(specFile, "utf8");
        const planText = readFileSync(file, "utf8");
        const spec = parseSpec(specText, shown(specFile), feature).value;
        const plan = parsePlan(planText, shown(file), feature).value;
        if (!spec || !plan) throw new Error(`${shown(file)} passed validation but couldn't be read.`);
        // A draft's items may still change or go, and BR-7 keeps an item's ID for good once it's in
        // the control room.
        if (plan.status !== "approved") {
          drafts.push(feature);
          continue;
        }
        const documents = [
          { file: specFile, text: specText, status: spec.status },
          { file, text: planText, status: plan.status },
        ];
        candidates.push({ feature, spec, plan, documents });
      }
      if (target !== undefined && drafts.length > 0) {
        io.err(
          `${shown(files[0] ?? "")} is a draft. Hum syncs a plan once it's approved: merge it with \`status: approved\`.\n`,
        );
        return 1;
      }

      // The settings are checked against the default branch before the control room is read.
      const opened = await openProject(env);
      if (!opened.ok) {
        io.err(opened.message);
        return 1;
      }
      const { project } = opened;
      const { trustedPeople } = project.config;
      const { isTrusted } = trustPolicy(project.room, trustedPeople);
      /** Why a document isn't approved, or undefined when it is. */
      const refusal = async (document: { file: string; text: string; status: DocumentStatus | undefined }) => {
        const approval = await approvalOfCopy(document, await project.published(shown(document.file)), isTrusted);
        return approval.approved ? undefined : `${shown(document.file)} isn't approved: ${approval.reason}`;
      };

      const totals = new Map<SyncAction, number>();
      const unapproved: string[] = [];
      let synced = 0;
      for (const { feature, spec, plan, documents } of candidates) {
        let refused: string | undefined;
        for (const document of documents) refused ??= await refusal(document);
        if (refused !== undefined) {
          unapproved.push(`${feature}: skipped, ${refused}`);
          if (target === undefined) continue;
          io.err(`${refused}. ${UNAPPROVED}\n`);
          return 1;
        }
        const result = await syncPlan(project.room, { spec, plan, trustedPeople, dryRun });
        for (const line of report(feature, result, dryRun)) io.out(`${line}\n`);
        for (const { action } of result.changes) totals.set(action, (totals.get(action) ?? 0) + 1);
        synced++;
      }
      for (const feature of drafts) io.out(`${feature}: skipped, the plan is a draft\n`);
      for (const line of unapproved) io.out(`${line}\n`);
      if (unapproved.length > 0) io.out(`${UNAPPROVED}\n`);

      const tally = ACTIONS.filter((action) => totals.has(action)).map(
        (action) => `${totals.get(action)} ${dryRun ? `to ${VERBS[action].todo}` : VERBS[action].done}`,
      );
      const where = `${project.controlRoom.repository} on GitHub`;
      const plans = count(synced, "plan");
      if (dryRun) {
        const todo = tally.length > 0 ? list(tally) : "nothing to change";
        io.out(`\nDry run of ${plans} against ${where}: ${todo}. Nothing was changed.\n`);
      } else {
        io.out(`\nSynced ${plans} to ${where}: ${tally.length > 0 ? list(tally) : "nothing to change"}.\n`);
      }
      return 0;
    },
  };
}

export const syncCommand = makeSyncCommand(localProjectEnv());
