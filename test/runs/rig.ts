// The fixture project on a GitHub held in memory, and clones of it. Each clone has its own branch,
// its own cache folder and its own session, and they all share one clock the test moves by hand.

import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryLauncher } from "../../src/agents/memory.js";
import { readSkill } from "../../src/agents/skills.js";
import { makeSyncCommand } from "../../src/cli/sync.js";
import { type RoomRecord, runReportsOf } from "../../src/control-room/contract.js";
import { GitHubRoom } from "../../src/control-room/github/room.js";
import type { RunItem, RunRecord } from "../../src/model/records.js";
import { openProject } from "../../src/project/project.js";
import { checkItem } from "../../src/runs/check.js";
import type { RunEnv } from "../../src/runs/env.js";
import { blockItem, countAgainstLimit, readBudget, type StepResult, startItem } from "../../src/runs/item.js";
import { type PushOptions, pushItem } from "../../src/runs/push.js";
import { qaItem } from "../../src/runs/qa.js";
import { readyItem } from "../../src/runs/ready.js";
import { contestFinding, reviewItem } from "../../src/runs/review.js";
import type { Variables } from "../../src/runs/session.js";
import type { CommandResult, Workspace } from "../../src/runs/workspace.js";
import { readTrusted } from "../../src/trust/trust.js";
import { comparisonOf, type Files } from "../checks/compare.js";
import { machine, merge, project, rewrite, scratch } from "../cli/checkout.js";
import { FakeGitHub } from "../control-room/github/fake-github.js";
import { bufferIo } from "../helpers.js";

/** The issues a sync of the fixture opens, in order. */
export const ISSUES = { feature: 1, "SL-1": 2, "SL-2": 3, "SL-3": 4 } as const;

export const evidence = (item: string) => `<!-- hum:evidence item=${item} -->\n## Intent\n\nDelivers ${item}.`;

/** What a builder writes for an item whose criteria are `criteria`. */
export const written = (criteria: readonly string[], deviations = "None.") =>
  [
    "## Intent",
    "",
    "Lets a cook build a list from recipes.",
    "",
    "## Proof",
    "",
    ...criteria.map((id) => `- ${id}: covered by \`npm test\`.`),
    "",
    "## Deviations",
    "",
    deviations,
    "",
    "## Risk",
    "",
    "**Level:** low",
    "",
    "Touches only the list.",
    "",
    "## Where to look",
    "",
    "`src/lists/list.ts`.",
    "",
  ].join("\n");

export interface CloneOptions {
  /** Who Hum runs as. Default `olive`. */
  login?: string;
  /** The process's environment: where an agent tool leaves its session ID. */
  variables?: Variables;
  /** Makes git refuse to switch branches, with these words. */
  gitRefuses?: string;
  /** What a switch of branch does to the project's files: the branch holds its own copy of them. */
  branchHolds?(cwd: string): void;
  /** Puts the cache where nothing can be written, as in a sandbox that protects the git folder. */
  readOnlyCache?: boolean;
}

export interface Clone {
  env: RunEnv;
  /** The clone's cache folder, as `<git folder>/hum`. */
  cache: string;
  branch(): string | undefined;
  /** Puts the checkout on a branch by hand. */
  checkout(branch: string): void;
  /** Commits on the branch the checkout is on: `files` replace or, with `undefined`, delete. Answers the commit. */
  commit(files?: Record<string, string | undefined>): string;
  head(): string | undefined;
  /** Files with changes that aren't committed. */
  loose: string[];
  /** What each of the project's check commands answers, by its command line. One that isn't here passes. */
  commands: Record<string, Partial<CommandResult> | (() => Partial<CommandResult>)>;
  /** The command lines that ran, in order. */
  ran: string[];
  /** Makes git refuse to push, with these words. */
  pushRefuses: string | undefined;
  /** What the command reads on its standard input. */
  stdin: string | undefined;
  /** Tracked files with changes that aren't committed. */
  modified: string[];
  /** The files lent to an agent that are still in the checkout, by name. */
  lent: Record<string, string>;
  /** Every file ever lent, in order, with its text. */
  handed: Array<{ name: string; text: string }>;
  /** What stands in for the agent tools. */
  launcher: MemoryLauncher;
  review(id: string): Promise<StepResult>;
  contest(id: string, finding: string, reason: string): Promise<StepResult>;
  qa(id: string): Promise<StepResult>;
  ready(id: string): Promise<StepResult>;
  /** `file` is where the evidence was read from, when it wasn't the standard input. */
  check(id: string, evidence?: string, file?: string): Promise<StepResult>;
  push(id: string, options?: { evidence?: string; file?: string; waitMs?: number }): Promise<StepResult>;
  start(id: string): Promise<StepResult>;
  block(id: string, why: { reason: string; question?: string }): Promise<StepResult>;
  count(id: string, kind: Parameters<typeof countAgainstLimit>[3]): Promise<StepResult>;
  budget(id: string): Promise<StepResult>;
}

export interface RigOptions {
  /** The `limits` section of hum/config.yaml, in place of the fixture's. Empty for the defaults. */
  limits?: string;
  /** Default true. */
  synced?: boolean;
  /** Changes the project's files before they are merged. */
  prepare?(cwd: string): void;
  /** The code the default branch holds, besides hum/. */
  base?: Files;
}

interface Tip {
  commit: string | undefined;
  files: Files;
}

export async function rig(options: RigOptions = {}) {
  const cwd = project();
  if (options.limits !== undefined) {
    rewrite(cwd, "hum/config.yaml", (text) => text.replace(/^limits:[\s\S]*$/m, options.limits ?? ""));
  }
  options.prepare?.(cwd);
  const github = new FakeGitHub({
    repository: "example-org/recipe-box",
    ownerKind: "organization",
    people: { olive: "admin", colin: "write", tess: "triage" },
  });
  merge(github, cwd);

  let at = Date.parse("2026-12-01T09:00:00Z");
  /** Branches some clone pushed, which every clone can then switch to. */
  const pushed = new Map<string, Tip>();
  const base: Files = options.base ?? {};
  let commits = 0;
  const hooks: { onWait: (() => void) | undefined } = { onWait: undefined };

  const clone = (given: CloneOptions = {}): Clone => {
    const { login = "olive", variables = {}, gitRefuses, branchHolds, readOnlyCache = false } = given;
    const folder = mkdtempSync(join(tmpdir(), "hum-clone-"));
    scratch.push(folder);
    // A folder can't be made inside a file, whoever runs the tests.
    if (readOnlyCache) writeFileSync(join(folder, "git"), "");
    const cache = readOnlyCache ? join(folder, "git", "hum") : join(folder, "hum");
    const main: Tip = { commit: "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567", files: base };
    const local = new Map<string, Tip>([["main", main]]);
    let branch: string | undefined = "main";
    const tip = (): Tip => local.get(branch ?? "") ?? { commit: undefined, files: {} };
    const state: Pick<
      Clone,
      "loose" | "commands" | "ran" | "pushRefuses" | "stdin" | "modified" | "lent" | "handed" | "launcher"
    > = {
      loose: [],
      commands: {},
      ran: [],
      pushRefuses: undefined,
      stdin: undefined,
      modified: [],
      lent: {},
      handed: [],
      launcher: new MemoryLauncher(),
    };
    // A branch another clone pushed arrives as it was pushed. A new one starts where the checkout is.
    const arrive = (name: string) => {
      if (!local.has(name)) local.set(name, { ...(pushed.get(name) ?? tip()) });
      if (!pushed.has(name)) pushed.set(name, { ...(local.get(name) as Tip) });
    };
    const workspace: Workspace = {
      branch: () => branch,
      cacheDir: () => cache,
      switchTo(name) {
        if (branch === name) return "already";
        if (gitRefuses !== undefined) throw new Error(gitRefuses);
        const known = local.has(name) || pushed.has(name);
        arrive(name);
        branch = name;
        branchHolds?.(cwd);
        return known ? "switched" : "created";
      },
      head: () => tip().commit,
      uncommitted: () => [...state.loose, ...state.modified],
      modified: () => [...state.modified],
      committed: (path) => path in tip().files,
      compare(against) {
        if (against !== "main") throw new Error(`git knows no branch ${against} to compare this one with.`);
        return comparisonOf(base, tip().files);
      },
      async run(command) {
        state.ran.push(command);
        const answer = state.commands[command];
        const result = typeof answer === "function" ? answer() : answer;
        return { passed: true, output: "", timedOut: false, ...result };
      },
      push(name) {
        if (state.pushRefuses !== undefined) throw new Error(state.pushRefuses);
        const sent = local.get(name);
        if (!sent?.commit) throw new Error(`error: src refspec ${name} does not match any`);
        pushed.set(name, { ...sent });
        github.push(name, sent.commit);
      },
      lend(name, text) {
        if (name in state.lent) return undefined;
        state.lent[name] = text;
        state.handed.push({ name, text });
        return () => {
          delete state.lent[name];
        };
      },
    };
    const env: RunEnv = {
      ...machine(cwd, github, login).env,
      now: () => new Date(at),
      variables: () => variables,
      workspace: () => workspace,
      async wait(ms) {
        at += ms;
        hooks.onWait?.();
      },
      read(file) {
        if (file !== "-") return readFileSync(join(cwd, file), "utf8");
        if (state.stdin === undefined) throw new Error("The standard input is closed.");
        return state.stdin;
      },
      launcher: () => state.launcher,
      skill: (name) => readSkill(name),
    };
    const opened = async () => {
      const result = await openProject(env);
      if (!result.ok) throw new Error(result.message);
      return result.project;
    };
    const passed = (text: string | undefined, file = "-") => (text === undefined ? undefined : { file, text });
    return Object.assign(state, {
      env,
      cache,
      branch: () => branch,
      checkout: (name: string) => {
        if (!local.has(name)) local.set(name, { ...tip() });
        branch = name;
      },
      commit(files: Record<string, string | undefined> = {}) {
        const next: Record<string, string> = { ...tip().files };
        for (const [path, text] of Object.entries(files)) {
          if (text === undefined) delete next[path];
          else next[path] = text;
        }
        const commit = createHash("sha1").update(`commit ${++commits}`).digest("hex");
        local.set(branch ?? "", { commit, files: next });
        return commit;
      },
      head: () => tip().commit,
      check: async (id: string, text?: string, file?: string) => checkItem(await opened(), env, id, passed(text, file)),
      push: async (id: string, options: { evidence?: string; file?: string; waitMs?: number } = {}) => {
        const push: PushOptions = { evidence: passed(options.evidence, options.file), waitMs: options.waitMs };
        return pushItem(await opened(), env, id, push);
      },
      start: async (id: string) => startItem(await opened(), env, id),
      block: async (id: string, why: { reason: string; question?: string }) => blockItem(await opened(), env, id, why),
      count: async (id: string, kind: Parameters<typeof countAgainstLimit>[3]) =>
        countAgainstLimit(await opened(), env, id, kind),
      budget: async (id: string) => readBudget(await opened(), env, id),
      review: async (id: string) => reviewItem(await opened(), env, id),
      contest: async (id: string, finding: string, reason: string) =>
        contestFinding(await opened(), env, id, { finding, reason }),
      qa: async (id: string) => qaItem(await opened(), env, id),
      ready: async (id: string) => readyItem(await opened(), env, id),
    });
  };

  const main = clone();
  if (options.synced ?? true) {
    const io = bufferIo();
    if ((await makeSyncCommand(main.env).run([], io)) !== 0) throw new Error(io.stderr);
  }

  const room = new GitHubRoom({ client: github.as("olive") });
  const records = async () => (await readTrusted(room)).records;
  const reports = async () => runReportsOf(await records());

  return {
    cwd,
    github,
    room,
    clone,
    /** A clone where olive runs Hum from a terminal of her own. */
    main,
    /** Moves the clock. */
    pass(minutes: number): void {
      at += minutes * 60_000;
    },
    now: () => new Date(at),
    /** Runs each time a command waits, after the clock has moved: what CI does meanwhile. */
    whileWaiting(run: (() => void) | undefined): void {
      hooks.onWait = run;
    },
    reports,
    /** The one run on record, and the item it builds. */
    async run(): Promise<{ run: RunRecord; item: RunItem }> {
      const all = await reports();
      const [first] = all;
      if (all.length !== 1 || !first?.run.items[0]) throw new Error(`Expected one run, found ${all.length}`);
      return { run: first.run, item: first.run.items[0] };
    },
    /** An item's issue as a trusted reader sees it. */
    async record(id: keyof typeof ISSUES): Promise<RoomRecord> {
      const found = (await records()).find((candidate) => candidate.ref === String(ISSUES[id]));
      if (!found) throw new Error(`There is no record for ${id}`);
      return found;
    },
    labels: (id: keyof typeof ISSUES) => [...github.issue(ISSUES[id]).labels].sort(),
    /** A comment written by hand on an item's issue. */
    reply: (login: string, id: keyof typeof ISSUES, body: string) => github.as(login).createComment(ISSUES[id], body),
  };
}

export type Rig = Awaited<ReturnType<typeof rig>>;
