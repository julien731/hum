import {
  type Commit,
  type CommitCheck,
  type GitHubClient,
  MOST_PULL_COMMITS,
  type Pull,
} from "../control-room/github/client.js";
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
    ...(pull.mergeCommit === null ? {} : { mergeCommit: pull.mergeCommit }),
  };
}

/** The words `git revert` leaves in a commit's message. */
const REVERTED_COMMIT = /\bThis reverts commit ([0-9a-f]{7,64})\b/g;
/** The words GitHub's own Revert button leaves in the pull request it opens, which a squash keeps. */
const REVERTED_PULL = /\bReverts (?:([\w.-]+\/[\w.-]+))?#(\d+)\b/g;

/** What a commit's message says it reverts in `repository`. Undefined when it says nothing of the kind. */
function toRevert(commit: Commit, repository: string): Revert | undefined {
  const commits = [...commit.message.matchAll(REVERTED_COMMIT)].map((match) => match[1] ?? "");
  const pullRequests = [...commit.message.matchAll(REVERTED_PULL)]
    .filter((match) => match[1] === undefined || match[1].toLowerCase() === repository.toLowerCase())
    .map((match) => Number(match[2]));
  if (commits.length === 0 && pullRequests.length === 0) return undefined;
  return { at: commit.committedAt, commits, pullRequests };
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
  | "listPullCommits"
  | "listPullReviews"
  | "listCommits"
  | "repository"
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

  async commits(number: number): Promise<PullRequestCommit[] | undefined> {
    const listed = await this.client.listPullCommits(number);
    // A list as long as GitHub makes them may be a cut one.
    if (listed.length >= MOST_PULL_COMMITS) return undefined;
    return listed
      .filter((commit) => commit.parents < 2)
      .map((commit) => ({ commit: commit.sha, at: commit.committedAt }));
  }

  // A review someone dismissed reads `DISMISSED`: the request it made no longer stands.
  async listChangeRequests(number: number): Promise<ChangeRequest[]> {
    return (await this.client.listPullReviews(number)).flatMap((review) =>
      review.state === "CHANGES_REQUESTED" && review.submittedAt !== null
        ? [{ author: review.author, at: review.submittedAt }]
        : [],
    );
  }

  async reverts(since: string): Promise<Revert[]> {
    return (await this.client.listCommits(since)).flatMap((commit) => {
      const revert = toRevert(commit, this.client.repository);
      return revert === undefined ? [] : [revert];
    });
  }
}
