// `MemoryCodeHost` is the code host itself, the way GitHub is, with what people do to a pull request
// by hand. Like a public repository, it lets anyone open one.

import {
  type Ci,
  type CiCheck,
  type CodeHost,
  ciOf,
  type NewPullRequest,
  type PullRequest,
  type PullRequestComment,
} from "./contract.js";

export interface Opened {
  author: string;
  /** Default `patch-<number>`. */
  branch?: string;
  description?: string;
  files?: readonly string[];
  draft?: boolean;
}

interface Stored {
  pull: PullRequest;
  files: string[];
  comments: PullRequestComment[];
}

export class MemoryCodeHost implements CodeHost {
  private readonly pulls: Stored[] = [];
  private readonly branches = new Map<string, string>();
  private readonly checks = new Map<string, CiCheck[]>();
  private readonly account: string;
  private minutes = 0;

  /** `account` is who opens the pull requests asked for through the contract. */
  constructor(account = "hum") {
    this.account = account;
  }

  open(opened: Opened): number {
    const number = this.pulls.length + 1;
    const openedAt = this.tick();
    const branch = opened.branch ?? `patch-${number}`;
    const pull: PullRequest = {
      number,
      author: opened.author,
      state: opened.draft ? "draft" : "ready",
      branch,
      // A branch nobody pushed by hand still has a commit, which no other branch shares.
      commit: this.branches.get(branch) ?? String(number).padStart(40, "0"),
      description: opened.description ?? "",
      openedAt,
      ...(opened.draft ? {} : { readyAt: openedAt }),
    };
    this.pulls.push({ pull, files: [...(opened.files ?? [])], comments: [] });
    return number;
  }

  /** A branch as git pushed it. The open pull requests from it move to the commit. */
  push(branch: string, commit: string): void {
    this.branches.set(branch, commit);
    for (const { pull } of this.pulls) {
      const open = pull.state === "draft" || pull.state === "ready";
      if (open && pull.branch === branch) pull.commit = commit;
    }
  }

  /** A comment someone writes by hand, as anyone can. */
  commentAs(author: string, number: number, body: string): void {
    this.find(number).comments.push({ author, body });
  }

  merge(number: number, by: string): void {
    const { pull } = this.find(number);
    pull.state = "merged";
    pull.mergedAt = this.tick();
    pull.mergedBy = by;
  }

  close(number: number): void {
    this.find(number).pull.state = "closed";
  }

  /** What CI says of a commit from now on: each call replaces the checks of the one before. */
  report(commit: string, checks: CiCheck[]): void {
    this.checks.set(commit, checks);
  }

  async defaultBranch(): Promise<string | undefined> {
    return "main";
  }

  async openPullRequest(opened: NewPullRequest): Promise<number> {
    return this.open({ author: this.account, ...opened });
  }

  async updateDescription(number: number, description: string): Promise<void> {
    this.find(number).pull.description = description;
  }

  async markReady(number: number): Promise<void> {
    const { pull } = this.find(number);
    if (pull.state !== "draft") return;
    pull.state = "ready";
    pull.readyAt = this.tick();
  }

  async comment(number: number, body: string): Promise<void> {
    this.commentAs(this.account, number, body);
  }

  async listPullRequestComments(number: number): Promise<PullRequestComment[]> {
    return this.find(number).comments.map((comment) => ({ ...comment }));
  }

  async ci(commit: string): Promise<Ci> {
    return ciOf((this.checks.get(commit) ?? []).map((check) => ({ ...check })));
  }

  async listPullRequests(): Promise<PullRequest[]> {
    return this.pulls.map(({ pull }) => ({ ...pull }));
  }

  async changedFiles(number: number): Promise<string[]> {
    return [...this.find(number).files];
  }

  private find(number: number): Stored {
    const found = this.pulls.find((candidate) => candidate.pull.number === number);
    if (!found) throw new Error(`There is no pull request ${number}.`);
    return found;
  }

  /** Each thing that happens to a pull request happens a minute after the one before. */
  private tick(): string {
    return new Date(Date.UTC(2026, 0, 5, 9, this.minutes++)).toISOString();
  }
}
