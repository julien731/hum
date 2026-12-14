// The few things the GitHub adapter asks of GitHub, for one repository (plan TD-9). The adapter in
// room.ts only knows this interface. octokit.ts implements it against the real API, and the tests
// have an in-memory GitHub that implements it too, so the adapter's mapping is tested without a
// network or a token.
//
// Everything here is in GitHub's own terms: issues, labels, comments. What they mean to Hum is the
// adapter's business.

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

export interface IssueChanges {
  title?: string;
  body?: string;
  state?: "open" | "closed";
  stateReason?: "completed" | "not_planned";
}

export interface GitHubClient {
  /** The repository every call is about, as `owner/name`. */
  readonly repository: string;

  /** The login of the account the token belongs to. */
  viewer(): Promise<string>;
  /** Whether the repository belongs to a person or to an organization. */
  ownerKind(): Promise<"user" | "organization">;
  /** Fails with status 403 when the token's account can't write to the repository itself. */
  permission(login: string): Promise<Permission>;

  /**
   * A file as the default branch holds it, with who made its last change and who merged the pull
   * request that brought it there. Undefined when the branch has no such file. `path` is relative
   * to the repository's root.
   */
  publishedFile(path: string): Promise<PublishedDocument | undefined>;

  /** Every issue, open or closed, oldest first. Pull requests are left out. */
  listIssues(): Promise<Issue[]>;
  getIssue(number: number): Promise<Issue>;
  createIssue(issue: { title: string; body: string }): Promise<Issue>;
  updateIssue(number: number, changes: IssueChanges): Promise<void>;

  /** Oldest first. */
  listComments(number: number): Promise<IssueComment[]>;
  createComment(number: number, body: string): Promise<void>;

  /** Whether the repository has a label of this name. */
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

  /** The issues that block this one. */
  listBlockedBy(number: number): Promise<IssueLink[]>;
  addBlockedBy(number: number, blockerId: number): Promise<void>;
  removeBlockedBy(number: number, blockerId: number): Promise<void>;
}

/** The calls that change something. The tests count them to prove a sync made none. */
export const WRITES = [
  "createIssue",
  "updateIssue",
  "createComment",
  "createLabel",
  "addLabels",
  "removeLabel",
  "addAssignees",
  "addSubIssue",
  "removeSubIssue",
  "addBlockedBy",
  "removeBlockedBy",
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
