// The adapter in room.ts reaches GitHub only through this interface, so its mapping can be tested
// against an in-memory GitHub, without a network or a token. Everything here is in GitHub's own terms:
// what issues, labels and comments mean to Hum is the adapter's business.

import type { PublishedDocument } from "../../model/approval.js";

export type { PublishedDocument };

export interface Issue {
  /** GitHub's own ID. The sub-issue and dependency calls take it instead of the number. */
  id: number;
  number: number;
  title: string;
  body: string;
  /** The login of who opened it. Empty when the account no longer exists. */
  author: string;
  state: "open" | "closed";
  /** Why it was closed, such as `completed` or `not_planned`. */
  stateReason: string | null;
  /** The names of its labels. Who applied each one is in the label events. */
  labels: string[];
  assignees: string[];
  /** How many comments it has, so a read can skip asking for them when there are none. */
  comments: number;
}

/** An issue named by another one: a parent, a sub-issue or a blocker. It can be in another repository. */
export interface IssueLink {
  id: number;
  number: number;
  /** `owner/name`. */
  repository: string;
}

export interface IssueComment {
  /** GitHub's own ID, which names the comment without its issue. */
  id: number;
  /** Empty when the account no longer exists. */
  author: string;
  body: string;
}

/** A label put on an issue or taken off it. An issue's events come oldest first. */
export interface LabelEvent {
  label: string;
  /** Who did it. Empty when GitHub doesn't say. */
  actor: string;
  added: boolean;
}

/**
 * What a person may do in the repository, as GitHub's collaborator permission reports it: `maintain`
 * counts as `write` and `triage` as `read`. On a public repository everyone has `read` at least.
 */
export type Permission = "admin" | "write" | "read" | "none";

export interface LabelDefinition {
  name: string;
  /** Six hex digits, without the `#`. */
  color: string;
  description: string;
}

export interface Pull {
  number: number;
  body: string;
  /** The login of who opened it. Empty when the account no longer exists. */
  author: string;
  state: "open" | "closed" | "merged";
  draft: boolean;
  /** The branch it is to be merged into. */
  base: string;
  /** The branch it comes from. Written `owner:branch` when that branch is in another repository. */
  head: string;
  /** The commit the head branch is on. */
  headCommit: string;
  /** ISO 8601, like the other times. */
  createdAt: string;
  /** When it was last marked ready for review. Null for one that was never a draft. */
  readyAt: string | null;
  mergedAt: string | null;
  /** Null until it is merged. Empty when the account no longer exists. */
  mergedBy: string | null;
  /** The commit the merge left on the base branch. Null until it is merged. */
  mergeCommit: string | null;
}

/** A commit, of a pull request or of a branch. */
export interface Commit {
  sha: string;
  message: string;
  /** ISO 8601. */
  committedAt: string;
  /** How many parents it has: two or more for a merge. */
  parents: number;
}

/** A review of a pull request, in GitHub's own words. */
export interface PullReview {
  /** Empty when the account no longer exists. */
  author: string;
  /** `APPROVED`, `CHANGES_REQUESTED`, `COMMENTED`, `DISMISSED` or `PENDING`. */
  state: string;
  /** Null for a review that isn't submitted yet. */
  submittedAt: string | null;
}

/** A check run or a commit status on a commit, in GitHub's own words. */
export interface CommitCheck {
  name: string;
  /** False while it is queued or running. */
  completed: boolean;
  /** How it ended, in lower case: `success`, `failure`, `cancelled`, `skipped`… Null until it has. */
  conclusion: string | null;
  url: string | null;
  /** What the check says of its result in a line, when it says anything. */
  summary: string | null;
}

export interface NewPull {
  /** A branch of the repository. */
  head: string;
  base: string;
  title: string;
  body: string;
  draft: boolean;
}

export interface IssueChanges {
  title?: string;
  body?: string;
  state?: "open" | "closed";
  stateReason?: "completed" | "not_planned";
}

/** GitHub lists this many commits of a pull request, and says nothing of the ones it left out. */
export const MOST_PULL_COMMITS = 250;

export interface GitHubClient {
  /** The repository every call is about, as `owner/name`. */
  readonly repository: string;

  /** The login of the account the token belongs to. */
  viewer(): Promise<string>;
  ownerKind(): Promise<"user" | "organization">;
  /** Fails with status 403 when the token's account can't write to the repository itself. */
  permission(login: string): Promise<Permission>;

  /**
   * A file as the default branch holds it, with who made its last change and who merged the pull
   * request that brought it there. Undefined when the branch has no such file. `path` is relative
   * to the repository's root.
   */
  publishedFile(path: string): Promise<PublishedDocument | undefined>;

  /** Undefined in a repository without a commit. */
  defaultBranch(): Promise<string | undefined>;
  /** Every pull request, whatever its state, oldest first. */
  listPulls(): Promise<Pull[]>;
  /** The paths a pull request changes, from the repository's root. A renamed file counts under both names. */
  listPullFiles(number: number): Promise<string[]>;
  /** The commits a pull request holds, oldest first: the first `MOST_PULL_COMMITS` of them, and no more. */
  listPullCommits(number: number): Promise<Commit[]>;
  /** Every review of a pull request, oldest first, by anyone. */
  listPullReviews(number: number): Promise<PullReview[]>;
  /** The commits the default branch gained from a moment on, oldest first. */
  listCommits(since: string): Promise<Commit[]>;
  createPull(pull: NewPull): Promise<Pull>;
  updatePull(number: number, changes: { body: string }): Promise<void>;
  /** Takes a pull request out of draft. Does nothing to one that isn't a draft. */
  markPullReady(number: number): Promise<void>;
  /** Every check run and commit status of a commit. Empty when it has none, or GitHub doesn't hold the commit. */
  listChecks(commit: string): Promise<CommitCheck[]>;

  /** Every issue, open or closed, oldest first. Pull requests are left out. */
  listIssues(): Promise<Issue[]>;
  getIssue(number: number): Promise<Issue>;
  createIssue(issue: { title: string; body: string }): Promise<Issue>;
  updateIssue(number: number, changes: IssueChanges): Promise<void>;

  /** Oldest first. A pull request's number gives the comments of its conversation. */
  listComments(number: number): Promise<IssueComment[]>;
  createComment(number: number, body: string): Promise<void>;
  /** Replaces the text of a comment, which stays its first author's. Takes write access for someone else's. */
  updateComment(id: number, body: string): Promise<void>;

  hasLabel(name: string): Promise<boolean>;
  createLabel(label: LabelDefinition): Promise<void>;
  listLabelEvents(number: number): Promise<LabelEvent[]>;
  addLabels(number: number, names: string[]): Promise<void>;
  removeLabel(number: number, name: string): Promise<void>;
  addAssignees(number: number, logins: string[]): Promise<void>;

  listSubIssues(parent: number): Promise<IssueLink[]>;
  parentOf(number: number): Promise<IssueLink | undefined>;
  /** Makes the issue with ID `childId` a sub-issue of `parent`, taking it from another parent if it has one. */
  addSubIssue(parent: number, childId: number): Promise<void>;
  removeSubIssue(parent: number, childId: number): Promise<void>;

  listBlockedBy(number: number): Promise<IssueLink[]>;
  addBlockedBy(number: number, blockerId: number): Promise<void>;
  removeBlockedBy(number: number, blockerId: number): Promise<void>;
}

/** The calls that change something. The tests count them to prove a sync made none. */
export const WRITES = [
  "createIssue",
  "updateIssue",
  "createComment",
  "updateComment",
  "createLabel",
  "addLabels",
  "removeLabel",
  "addAssignees",
  "addSubIssue",
  "removeSubIssue",
  "addBlockedBy",
  "removeBlockedBy",
  "createPull",
  "updatePull",
  "markPullReady",
] as const satisfies ReadonlyArray<keyof GitHubClient>;

/** GitHub refused a request, or couldn't be reached. */
export class GitHubError extends Error {
  constructor(
    /** The HTTP status. 500 when GitHub couldn't be reached at all. */
    readonly status: number,
    message: string,
    /** What GitHub said about its rate limits, when it said anything. */
    readonly limits: {
      /** Seconds to wait before asking again. */
      retryAfter?: number | undefined;
      /** How many requests are left in the current window. */
      remaining?: number | undefined;
      /** When the window ends, in seconds since 1970. */
      reset?: number | undefined;
    } = {},
  ) {
    super(message);
    this.name = "GitHubError";
  }
}

export function hasStatus(error: unknown, status: number): error is GitHubError {
  return error instanceof GitHubError && error.status === status;
}
