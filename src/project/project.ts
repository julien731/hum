// Opening a project (plan M2, TD-1): the one step every command that reads the control room takes
// first. It finds hum/, reads and validates hum/config.yaml, checks that the file is the one on the
// default branch, opens the control room and checks that Hum runs as an account the project trusts.
//
// The settings check is spec BR-1. hum/config.yaml decides whose issues, comments and labels Hum
// reads, so a copy edited on a branch, or by an agent during a run, must not take effect before
// someone with write access has put it on the default branch. The copy it's compared with comes
// from the repository the checkout's `origin` names, never from the one the file names: otherwise
// an edited file could choose what it is compared with. The check comes before anything is read
// from the control room, on a dry run too.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ControlRoom } from "../control-room/contract.js";
import type { GitHubClient } from "../control-room/github/client.js";
import { octokitClient } from "../control-room/github/octokit.js";
import { withRetry } from "../control-room/github/retry.js";
import { GitHubRoom } from "../control-room/github/room.js";
import { findToken } from "../control-room/github/token.js";
import { type Config, type ControlRoomConfig, parseConfig } from "../formats/config.js";
import { type Diagnostic, formatDiagnostic } from "../formats/diagnostics.js";
import { type PublishedDocument, sameText } from "../model/approval.js";
import { requireTrustedActor } from "../trust/trust.js";
import { githubRepository } from "./origin.js";

/** The settings file, from the project's root. */
export const CONFIG_FILE = "hum/config.yaml";

/** What opening a project needs from the machine it runs on. Tests pass an in-memory GitHub. */
export interface ProjectEnv {
  /** The project's root: the folder that holds hum/. */
  cwd(): string;
  /** Where the project is inside its repository: empty at the root, `apps/web/` in that folder. */
  prefix(): string;
  /** The URL of the checkout's `origin` remote. Undefined when it has none. */
  origin(): string | undefined;
  /** A client for one GitHub repository, as the account Hum runs as. */
  github(repository: string): Promise<GitHubClient>;
}

/** An open project: its settings, checked against the default branch, and its control room. */
export interface Project {
  root: string;
  config: Config;
  controlRoom: ControlRoomConfig;
  room: ControlRoom;
  /** The repository the checkout comes from, as `owner/name`: the one `origin` names. */
  repository: string;
  /**
   * A file of the project as the default branch of `repository` holds it, with who brought it
   * there. `file` is relative to the project's root. Undefined when the branch has no such file.
   */
  published(file: string): Promise<PublishedDocument | undefined>;
}

/** A project, or why it can't be opened, as the message to show. Nothing was read from the control room then. */
export type Opened = { ok: true; project: Project } | { ok: false; message: string };

/** hum/config.yaml as it is on disk, read and validated. No file is no settings, which is valid. */
export function readSettings(root: string): {
  text: string | undefined;
  config: Config | undefined;
  diagnostics: Diagnostic[];
} {
  const file = join(root, CONFIG_FILE);
  if (!existsSync(file)) return { text: undefined, config: undefined, diagnostics: [] };
  const text = readFileSync(file, "utf8");
  const { value, diagnostics } = parseConfig(text, CONFIG_FILE);
  return { text, config: value, diagnostics };
}

export const NO_CONTROL_ROOM = [
  "Hum doesn't know where this project's control room is. Add it to hum/config.yaml:",
  "",
  "control_room:",
  "  adapter: github",
  "  repository: owner/name",
  "",
  "Then commit it to the default branch.",
  "",
].join("\n");

const ON_DEFAULT_BRANCH =
  "Hum only uses the settings the default branch holds, so that a change to them takes effect once someone with write access has put it there";

/** Why the settings on disk can't be used, or undefined when they match the default branch. */
function settingsRefusal(onDisk: string | undefined, published: PublishedDocument | undefined): string | undefined {
  if (onDisk === undefined && published === undefined) return undefined;
  if (published === undefined) {
    return `${CONFIG_FILE} isn't on the default branch yet. ${ON_DEFAULT_BRANCH}: commit it to the default branch first, then run this again.`;
  }
  if (onDisk === undefined) {
    return `${CONFIG_FILE} differs from the version on ${published.branch}: this checkout doesn't have it. ${ON_DEFAULT_BRANCH}: restore it, or remove it from ${published.branch} first.`;
  }
  if (!sameText(onDisk, published.text)) {
    return `${CONFIG_FILE} differs from the version on ${published.branch}. ${ON_DEFAULT_BRANCH}: commit your change to ${published.branch} first, then run this again.`;
  }
  return undefined;
}

function originRefusal(remote: string | undefined): string {
  const why =
    remote === undefined
      ? "this checkout has no `origin` remote"
      : // The URL isn't shown: it can hold a token.
        "`origin` isn't a repository on github.com";
  return `Hum compares ${CONFIG_FILE} with the copy on the default branch of the repository \`origin\` names, and ${why}. Run this from a clone of the project's GitHub repository.`;
}

/**
 * Opens the project in `env.cwd()` for a command that reads its control room. Refuses, before
 * anything is read from the control room, when hum/config.yaml is invalid or isn't the copy on the
 * default branch, or when no control room is set up. Throws when Hum runs as an account the
 * project doesn't trust, as `requireTrustedActor` does.
 */
export async function openProject(env: ProjectEnv): Promise<Opened> {
  const root = env.cwd();
  if (!existsSync(join(root, "hum"))) {
    return { ok: false, message: "There is no hum/ folder here. Run this from your project's root.\n" };
  }
  const settings = readSettings(root);
  if (settings.diagnostics.length > 0) {
    const lines = settings.diagnostics.map((diagnostic) => `${formatDiagnostic(diagnostic)}\n`);
    const fix = settings.diagnostics.length === 1 ? "this problem" : "these problems";
    return { ok: false, message: `${lines.join("")}\nFix ${fix} first.\n` };
  }

  const remote = env.origin();
  const repository = remote === undefined ? undefined : githubRepository(remote);
  if (repository === undefined) return { ok: false, message: `${originRefusal(remote)}\n` };

  // One client for each repository, so a control room kept in the checkout's own repository is
  // asked who Hum is only once.
  const clients = new Map<string, Promise<GitHubClient>>();
  const client = (name: string) => {
    const key = name.toLowerCase();
    let found = clients.get(key);
    if (!found) {
      found = env.github(name);
      clients.set(key, found);
    }
    return found;
  };
  const code = await client(repository);
  const prefix = env.prefix();
  const published = (file: string) => code.publishedFile(`${prefix}${file.split("\\").join("/")}`);

  const refused = settingsRefusal(settings.text, await published(CONFIG_FILE));
  if (refused !== undefined) return { ok: false, message: `${refused}\n` };
  const config = settings.config;
  const controlRoom = config?.controlRoom;
  if (!config || !controlRoom) return { ok: false, message: NO_CONTROL_ROOM };

  const room = new GitHubRoom({ client: await client(controlRoom.repository) });
  // Before anything else is read: an account that can't write isn't told who can.
  await requireTrustedActor(room, config.trustedPeople);
  return { ok: true, project: { root, config, controlRoom, room, repository, published } };
}

/** What git says, or undefined when it says nothing or isn't there. */
function git(cwd: string, args: string[]): string | undefined {
  try {
    const answer = execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return answer === "" ? undefined : answer;
  } catch {
    return undefined;
  }
}

/** The machine Hum runs on: the current folder, its git checkout and the real GitHub. */
export function localProjectEnv(): ProjectEnv {
  let token: Promise<string> | undefined;
  return {
    cwd: () => process.cwd(),
    prefix: () => git(process.cwd(), ["rev-parse", "--show-prefix"]) ?? "",
    origin: () => git(process.cwd(), ["remote", "get-url", "origin"]),
    async github(repository) {
      token ??= findToken();
      return withRetry(octokitClient({ token: await token, repository }));
    },
  };
}
