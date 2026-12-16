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
  description: string;
  /** ISO 8601, like the other times. */
  openedAt: string;
  /** When it was last marked ready for review: when it was opened, for one that was never a draft. */
  readyAt?: string;
  mergedAt?: string;
  /** Empty when the code host can't say. */
  mergedBy?: string;
}

export interface CodeHost {
  /**
   * Every pull request into the default branch, oldest first, including any that only claims to be
   * an item's: see items.ts.
   */
  listPullRequests(): Promise<PullRequest[]>;
  /**
   * The paths a pull request changes, from the repository's root. Asked one pull request at a time,
   * since a project's history can hold thousands of them.
   */
  changedFiles(number: number): Promise<string[]>;
}
