// `hum sync [plan] [--dry-run]` (plan M1-4, AC-5): pushes approved plans to the project's control
// room. The syncing itself is src/control-room/sync.ts; this file finds the plans, checks them,
// opens the control room hum/config.yaml names, and says what changed.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import type { ControlRoom } from "../control-room/contract.js";
import { octokitClient } from "../control-room/github/octokit.js";
import { withRetry } from "../control-room/github/retry.js";
import { GitHubRoom } from "../control-room/github/room.js";
import { findToken } from "../control-room/github/token.js";
import { type SyncAction, type SyncResult, syncPlan } from "../control-room/sync.js";
import { type ControlRoomConfig, parseConfig } from "../formats/config.js";
import { type Diagnostic, formatDiagnostic } from "../formats/diagnostics.js";
import { parsePlan } from "../formats/plan.js";
import { validatePath } from "../formats/project.js";
import { parseSpec } from "../formats/spec.js";
import type { Command } from "./io.js";
import { EXIT_USAGE } from "./main.js";

export interface SyncEnv {
  cwd(): string;
  /** Opens the control room the project's configuration names, as the account Hum runs as. */
  openRoom(config: ControlRoomConfig): Promise<ControlRoom>;
}

/** One room for the whole command, so who can write is asked once for every plan it syncs. */
async function openGitHub(config: ControlRoomConfig): Promise<ControlRoom> {
  const token = await findToken();
  return new GitHubRoom({ client: withRetry(octokitClient({ token, repository: config.repository })) });
}

const NO_CONTROL_ROOM = [
  "Hum doesn't know where this project's control room is. Add it to hum/config.yaml:",
  "",
  "control_room:",
  "  adapter: github",
  "  repository: owner/name",
  "",
].join("\n");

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

export function makeSyncCommand(env: SyncEnv): Command {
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

      // Everything is checked before anything is synced.
      const configFile = join(root, "hum/config.yaml");
      const config = existsSync(configFile)
        ? parseConfig(readFileSync(configFile, "utf8"), shown(configFile))
        : { value: undefined, diagnostics: [] };
      const diagnostics: Diagnostic[] = [...config.diagnostics];
      for (const file of files) diagnostics.push(...validatePath(shown(file), root).diagnostics);
      if (diagnostics.length > 0) {
        for (const diagnostic of diagnostics) io.out(`${formatDiagnostic(diagnostic)}\n`);
        io.out(`\nFix ${diagnostics.length === 1 ? "this problem" : "these problems"} first. Nothing was synced.\n`);
        return 1;
      }
      const controlRoom = config.value?.controlRoom;
      if (!controlRoom) {
        io.err(NO_CONTROL_ROOM);
        return 1;
      }

      const approved = [];
      const drafts: string[] = [];
      for (const file of files) {
        const folder = dirname(file);
        const feature = basename(folder);
        const specFile = join(folder, "spec.md");
        const spec = parseSpec(readFileSync(specFile, "utf8"), shown(specFile), feature).value;
        const plan = parsePlan(readFileSync(file, "utf8"), shown(file), feature).value;
        if (!spec || !plan) throw new Error(`${shown(file)} passed validation but couldn't be read.`);
        // Merging a plan with `status: approved` is what approves it (spec OQ-1). A draft's items
        // may still change or go, and BR-7 keeps an item's ID for good once it's in the control room.
        if (plan.status === "approved") approved.push({ feature, spec, plan });
        else drafts.push(feature);
      }
      if (target !== undefined && drafts.length > 0) {
        io.err(
          `${shown(files[0] ?? "")} is a draft. Hum syncs a plan once it's approved: merge it with \`status: approved\`.\n`,
        );
        return 1;
      }

      const totals = new Map<SyncAction, number>();
      if (approved.length > 0) {
        const room = await env.openRoom(controlRoom);
        for (const { feature, spec, plan } of approved) {
          const result = await syncPlan(room, { spec, plan, trustedPeople: config.value?.trustedPeople ?? [], dryRun });
          for (const line of report(feature, result, dryRun)) io.out(`${line}\n`);
          for (const { action } of result.changes) totals.set(action, (totals.get(action) ?? 0) + 1);
        }
      }
      for (const feature of drafts) io.out(`${feature}: skipped, the plan is a draft\n`);

      const tally = ACTIONS.filter((action) => totals.has(action)).map(
        (action) => `${totals.get(action)} ${dryRun ? `to ${VERBS[action].todo}` : VERBS[action].done}`,
      );
      const where = `${controlRoom.repository} on GitHub`;
      const plans = count(approved.length, "plan");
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

export const syncCommand = makeSyncCommand({ cwd: () => process.cwd(), openRoom: openGitHub });
