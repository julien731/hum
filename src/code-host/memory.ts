// `MemoryCodeHost` is the code host itself, the way GitHub is, with what people do to a pull request
// by hand. Like a public repository, it lets anyone open one.

import {
  type ChangeRequest,
  type Ci,
  type CiCheck,
  type CodeHost,
  ciOf,
  type NewPullRequest,
  type PullRequest,
  type PullRequestComment,
  type PullRequestCommit,
  type Revert,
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
  commits: PullRequestCommit[];
  changeRequests: ChangeRequest[];
}

export class MemoryCodeHost implements CodeHost {
  private readonly pulls: Stored[] = [];
  private readonly branches = new Map<string, string>();
  private readonly checks = new Map<string, CiCheck[]>();
  private readonly reverted: Revert[] = [];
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
    this.pulls.push({
      pull,
      files: [...(opened.files ?? [])],
      comments: [],
      commits: [{ commit: pull.commit, at: openedAt }],
      changeRequests: [],
    });
    return number;
  }

  /**
   * A branch as git pushed it. The open pull requests from it move to the commit. With `merge`, the
   * commit is one that brings another branch into this one.
   */
  push(branch: string, commit: string, how: { merge?: boolean } = {}): void {
    this.branches.set(branch, commit);
    for (const { pull, commits } of this.pulls) {
      const open = pull.state === "draft" || pull.state === "ready";
      if (!open || pull.branch !== branch || pull.commit === commit) continue;
      pull.commit = commit;
      const at = this.tick();
      if (!how.merge) commits.push({ commit, at });
    }
  }

  /** Lets time go by before the next thing happens. */
  wait(minutes: number): void {
    this.minutes += minutes;
  }

  /** A review that asks for changes, as anyone can leave one. */
  requestChanges(author: string, number: number): void {
    this.find(number).changeRequests.push({ author, at: this.tick() });
  }

  /** The default branch undoing a merged pull request, in a commit that names its merge or its number. */
  revert(number: number, naming: "commit" | "pull-request" = "commit"): void {
    const { pull } = this.find(number);
    const commits = naming === "commit" && pull.mergeCommit !== undefined ? [pull.mergeCommit] : [];
    this.reverted.push({ at: this.tick(), commits, pullRequests: naming === "pull-request" ? [number] : [] });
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
    pull.mergeCommit = String(number).padEnd(40, "e");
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

  async commits(number: number): Promise<PullRequestCommit[]> {
    return this.find(number).commits.map((commit) => ({ ...commit }));
  }

  async listChangeRequests(number: number): Promise<ChangeRequest[]> {
    return this.find(number).changeRequests.map((request) => ({ ...request }));
  }

  async reverts(since: string): Promise<Revert[]> {
    return this.reverted
      .filter((revert) => Date.parse(revert.at) >= Date.parse(since))
      .map((revert) => ({ ...revert, commits: [...revert.commits], pullRequests: [...revert.pullRequests] }));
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
