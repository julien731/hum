import type { GitHubClient, Pull } from "../control-room/github/client.js";
import type { CodeHost, PullRequest } from "./contract.js";

function toPullRequest(pull: Pull): PullRequest {
  const state = pull.state === "open" ? (pull.draft ? "draft" : "ready") : pull.state;
  return {
    number: pull.number,
    author: pull.author,
    state,
    description: pull.body,
    openedAt: pull.createdAt,
    ...(pull.draft ? {} : { readyAt: pull.readyAt ?? pull.createdAt }),
    ...(pull.mergedAt === null ? {} : { mergedAt: pull.mergedAt }),
    ...(pull.mergedBy === null ? {} : { mergedBy: pull.mergedBy }),
  };
}

export class GitHubCodeHost implements CodeHost {
  private readonly client: Pick<GitHubClient, "defaultBranch" | "listPulls" | "listPullFiles">;

  constructor(client: Pick<GitHubClient, "defaultBranch" | "listPulls" | "listPullFiles">) {
    this.client = client;
  }

  async listPullRequests(): Promise<PullRequest[]> {
    const branch = await this.client.defaultBranch();
    // A pull request merged into another branch hasn't brought its work to the project yet.
    return (await this.client.listPulls()).filter((pull) => pull.base === branch).map(toPullRequest);
  }

  changedFiles(number: number): Promise<string[]> {
    return this.client.listPullFiles(number);
  }
}
