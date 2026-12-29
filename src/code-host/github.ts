import type { CommitCheck, GitHubClient, Pull } from "../control-room/github/client.js";
import {
  type Ci,
  type CiCheck,
  type CodeHost,
  ciOf,
  type NewPullRequest,
  type PullRequest,
  type PullRequestComment,
} from "./contract.js";

function toPullRequest(pull: Pull): PullRequest {
  const state = pull.state === "open" ? (pull.draft ? "draft" : "ready") : pull.state;
  return {
    number: pull.number,
    author: pull.author,
    state,
    branch: pull.head,
    commit: pull.headCommit,
    description: pull.body,
    openedAt: pull.createdAt,
    ...(pull.draft ? {} : { readyAt: pull.readyAt ?? pull.createdAt }),
    ...(pull.mergedAt === null ? {} : { mergedAt: pull.mergedAt }),
    ...(pull.mergedBy === null ? {} : { mergedBy: pull.mergedBy }),
  };
}

/** How a check that did no harm ends. Anything else that has ended, such as a cancelled check, has failed. */
const PASSED = ["success", "neutral", "skipped"];

function toCiCheck(check: CommitCheck): CiCheck {
  const state = !check.completed ? "running" : PASSED.includes(check.conclusion ?? "") ? "passing" : "failing";
  return {
    name: check.name,
    state,
    ...(check.url ? { url: check.url } : {}),
    ...(check.summary ? { summary: check.summary } : {}),
  };
}

type Client = Pick<
  GitHubClient,
  | "defaultBranch"
  | "listPulls"
  | "listPullFiles"
  | "createPull"
  | "updatePull"
  | "markPullReady"
  | "listChecks"
  | "listComments"
  | "createComment"
>;

export class GitHubCodeHost implements CodeHost {
  private readonly client: Client;

  constructor(client: Client) {
    this.client = client;
  }

  defaultBranch(): Promise<string | undefined> {
    return this.client.defaultBranch();
  }

  async openPullRequest(opened: NewPullRequest): Promise<number> {
    const base = await this.client.defaultBranch();
    if (base === undefined) throw new Error("The repository has no default branch to open a pull request into.");
    const pull = await this.client.createPull({
      head: opened.branch,
      base,
      title: opened.title,
      body: opened.description,
      draft: opened.draft,
    });
    return pull.number;
  }

  updateDescription(number: number, description: string): Promise<void> {
    return this.client.updatePull(number, { body: description });
  }

  markReady(number: number): Promise<void> {
    return this.client.markPullReady(number);
  }

  // GitHub keeps a pull request's conversation as the comments of the issue with its number.
  comment(number: number, body: string): Promise<void> {
    return this.client.createComment(number, body);
  }

  async listPullRequestComments(number: number): Promise<PullRequestComment[]> {
    return (await this.client.listComments(number)).map(({ author, body }) => ({ author, body }));
  }

  async ci(commit: string): Promise<Ci> {
    return ciOf((await this.client.listChecks(commit)).map(toCiCheck));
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
