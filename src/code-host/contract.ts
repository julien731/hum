// Pull requests live where the code is, which isn't always where the control room is: a project can
// keep its records in another tool and its code on GitHub.

export const PULL_REQUEST_STATES = ["draft", "ready", "merged", "closed"] as const;
/** `ready`: open and marked ready for review. `closed`: closed without being merged. */
export type PullRequestState = (typeof PULL_REQUEST_STATES)[number];

export interface PullRequest {
  number: number;
  /** Who opened it. Empty when the code host can't say. */
  author: string;
  state: PullRequestState;
  /** The branch it comes from. Written `owner:branch` when that branch is in another repository. */
  branch: string;
  /** The commit that branch is on: what the pull request would bring in. */
  commit: string;
  description: string;
  /** ISO 8601, like the other times. */
  openedAt: string;
  /** When it was last marked ready for review: when it was opened, for one that was never a draft. */
  readyAt?: string;
  mergedAt?: string;
  /** Empty when the code host can't say. */
  mergedBy?: string;
  /** The commit that brought it to the default branch, when the code host says. */
  mergeCommit?: string;
}

export interface PullRequestComment {
  /** Who wrote it. Empty when the code host can't say. */
  author: string;
  body: string;
}

export interface PullRequestCommit {
  commit: string;
  /** When it was committed, which is as close as a code host gets to when it was pushed. */
  at: string;
}

/** A review that asks for changes and that nobody withdrew. */
export interface ChangeRequest {
  /** Who asked. Empty when the code host can't say. */
  author: string;
  at: string;
}

/** A commit of the default branch that says it undoes earlier work. */
export interface Revert {
  at: string;
  /** The commits it says it reverts. */
  commits: string[];
  /** The pull requests it says it reverts, by number. */
  pullRequests: number[];
}

export const CI_STATES = ["passing", "failing", "running", "absent"] as const;
/**
 * What CI says of a commit. `running`: at least one check hasn't finished. `failing`: every check
 * has finished and one failed. `absent`: nothing has reported on the commit, which is how a project
 * without CI looks, and how any project looks in the first moments after a push.
 */
export type CiState = (typeof CI_STATES)[number];

export interface CiCheck {
  name: string;
  state: "passing" | "failing" | "running";
  /** Where its log is, when the code host says. */
  url?: string;
  /** What the check says of its result in a line, when it says anything. */
  summary?: string;
}

export interface Ci {
  state: CiState;
  checks: CiCheck[];
}

/** The state of a commit, from the checks that report on it. */
export function ciOf(checks: CiCheck[]): Ci {
  const has = (state: CiCheck["state"]) => checks.some((check) => check.state === state);
  const state = checks.length === 0 ? "absent" : has("running") ? "running" : has("failing") ? "failing" : "passing";
  return { state, checks };
}

export interface NewPullRequest {
  /** A branch of the repository itself. */
  branch: string;
  title: string;
  description: string;
  draft: boolean;
}

export interface CodeHost {
  /** The branch pull requests are merged into. Undefined in a repository without a commit. */
  defaultBranch(): Promise<string | undefined>;
  /** Opens a pull request into the default branch, and answers its number. */
  openPullRequest(opened: NewPullRequest): Promise<number>;
  updateDescription(number: number, description: string): Promise<void>;
  /** Marks a draft pull request ready for review. One that is ready already stays as it is. */
  markReady(number: number): Promise<void>;
  /** Posts a comment on the pull request's conversation. */
  comment(number: number, body: string): Promise<void>;
  /** What CI says of a commit, asked each time: nothing of it is kept. */
  ci(commit: string): Promise<Ci>;

  /**
   * Every pull request into the default branch, oldest first, including any that only claims to be
   * an item's: see items.ts.
   */
  listPullRequests(): Promise<PullRequest[]>;
  /**
   * Every comment on a pull request's conversation, oldest first, including any that only claims to
   * be Hum's: see items.ts.
   */
  listPullRequestComments(number: number): Promise<PullRequestComment[]>;
  /**
   * The paths a pull request changes, from the repository's root. Asked one pull request at a time,
   * since a project's history can hold thousands of them.
   */
  changedFiles(number: number): Promise<string[]>;
  /**
   * The commits a pull request brings, oldest first. One that only merges another branch into the
   * pull request's own is left out: it brings none of the pull request's work. Undefined when the
   * code host can't tell whether it gave them all.
   */
  commits(number: number): Promise<PullRequestCommit[] | undefined>;
  /**
   * The times someone asked for changes on a pull request, oldest first, including by people who
   * have no say in the project: see items.ts.
   */
  listChangeRequests(number: number): Promise<ChangeRequest[]>;
  /** What the default branch reverted from a moment on, oldest first. */
  reverts(since: string): Promise<Revert[]>;
}
