// `MemoryCodeHost` is the code host itself, the way GitHub is, with what people do to a pull request
// by hand. Like a public repository, it lets anyone open one.

import type { CodeHost, PullRequest } from "./contract.js";

export interface Opened {
  author: string;
  description?: string;
  files?: readonly string[];
  draft?: boolean;
}

export class MemoryCodeHost implements CodeHost {
  private readonly pulls: Array<{ pull: PullRequest; files: string[] }> = [];
  private minutes = 0;

  open(opened: Opened): number {
    const number = this.pulls.length + 1;
    const openedAt = this.tick();
    const pull: PullRequest = {
      number,
      author: opened.author,
      state: opened.draft ? "draft" : "ready",
      description: opened.description ?? "",
      openedAt,
      ...(opened.draft ? {} : { readyAt: openedAt }),
    };
    this.pulls.push({ pull, files: [...(opened.files ?? [])] });
    return number;
  }

  markReady(number: number): void {
    const { pull } = this.find(number);
    pull.state = "ready";
    pull.readyAt = this.tick();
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

  async listPullRequests(): Promise<PullRequest[]> {
    return this.pulls.map(({ pull }) => ({ ...pull }));
  }

  async changedFiles(number: number): Promise<string[]> {
    return [...this.find(number).files];
  }

  private find(number: number): { pull: PullRequest; files: string[] } {
    const found = this.pulls.find((candidate) => candidate.pull.number === number);
    if (!found) throw new Error(`There is no pull request ${number}.`);
    return found;
  }

  /** Each thing that happens to a pull request happens a minute after the one before. */
  private tick(): string {
    return new Date(Date.UTC(2026, 0, 5, 9, this.minutes++)).toISOString();
  }
}
