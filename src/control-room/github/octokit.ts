// Only translates between GitHub's API and the plain shapes of client.ts. Retries are added around it
// by retry.ts.

import { Octokit } from "@octokit/rest";
import { HUM_VERSION } from "../../version.js";
import {
  type Commit,
  type CommitCheck,
  type GitHubClient,
  GitHubError,
  type Issue,
  type IssueLink,
  type Permission,
  type PublishedDocument,
  type Pull,
} from "./client.js";

export interface OctokitClientOptions {
  token: string;
  /** `owner/name`. */
  repository: string;
  /**
   * Only list the issues changed at or after this time (ISO 8601). The live tests use it to skip
   * what earlier runs left in the sandbox; a project never sets it, since sync needs every record.
   */
  since?: string | undefined;
  /** Replaces the built-in `fetch`, for tests. */
  fetch?: typeof fetch | undefined;
  /**
   * Told when GitHub marks a request as deprecated. Nobody running `hum sync` can act on that, so
   * by default it goes nowhere; the live tests print it, which is how maintainers find out.
   */
  warn?: ((message: string) => void) | undefined;
}

const TIMEOUT_MS = 30_000;

/**
 * The version of GitHub's REST API this client is written for. Without it GitHub picks its oldest
 * supported version, which it has scheduled for removal.
 */
export const API_VERSION = "2026-03-10";

const quiet = () => {};

interface RawIssue {
  id: number;
  number: number;
  title: string;
  body?: string | null | undefined;
  user?: { login: string } | null | undefined;
  state: string;
  state_reason?: string | null | undefined;
  labels: Array<string | { name?: string | undefined }>;
  assignees?: Array<{ login: string }> | null | undefined;
  comments: number;
  repository_url: string;
}

function toIssue(raw: RawIssue): Issue {
  return {
    id: raw.id,
    number: raw.number,
    title: raw.title,
    body: raw.body ?? "",
    author: raw.user?.login ?? "",
    state: raw.state === "closed" ? "closed" : "open",
    stateReason: raw.state_reason ?? null,
    labels: raw.labels.flatMap((label) => (typeof label === "string" ? [label] : label.name ? [label.name] : [])),
    assignees: (raw.assignees ?? []).map((assignee) => assignee.login),
    comments: raw.comments,
  };
}

function toLink(raw: Pick<RawIssue, "id" | "number" | "repository_url">): IssueLink {
  // https://api.github.com/repos/<owner>/<name>
  return { id: raw.id, number: raw.number, repository: raw.repository_url.split("/").slice(-2).join("/") };
}

/**
 * Read through GitHub's GraphQL API because its REST list of issues takes several seconds to show an
 * issue that was just opened (3 to 7 measured in December 2026), so a sync started right after another
 * one would open everything a second time. The GraphQL list shows a new issue at once, and it leaves
 * pull requests out.
 */
const LIST_ISSUES = `query ($owner: String!, $name: String!, $after: String, $since: DateTime) {
  repository(owner: $owner, name: $name) {
    issues(first: 100, after: $after, orderBy: { field: CREATED_AT, direction: ASC }, filterBy: { since: $since }) {
      pageInfo { hasNextPage endCursor }
      nodes {
        fullDatabaseId
        number
        title
        body
        state
        stateReason
        author { login }
        labels(first: 100) { nodes { name } }
        assignees(first: 100) { nodes { login } }
        comments { totalCount }
      }
    }
  }
}`;

interface ListedIssue {
  /** The ID the REST API calls `id`, as a string because it doesn't fit in 32 bits. */
  fullDatabaseId: string;
  number: number;
  title: string;
  body: string;
  state: "OPEN" | "CLOSED";
  stateReason: string | null;
  /** Null when the account was deleted. */
  author: { login: string } | null;
  labels: { nodes: Array<{ name: string }> } | null;
  assignees: { nodes: Array<{ login: string }> };
  comments: { totalCount: number };
}

interface ListedPage {
  repository: {
    issues: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ListedIssue[] };
  };
}

function fromListed(raw: ListedIssue): Issue {
  return {
    id: Number(raw.fullDatabaseId),
    number: raw.number,
    title: raw.title,
    body: raw.body,
    author: raw.author?.login ?? "",
    state: raw.state === "CLOSED" ? "closed" : "open",
    stateReason: raw.stateReason?.toLowerCase() ?? null,
    labels: (raw.labels?.nodes ?? []).map((label) => label.name),
    assignees: raw.assignees.nodes.map((assignee) => assignee.login),
    comments: raw.comments.totalCount,
  };
}

const LIST_PULLS = `query ($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(first: 100, after: $after, orderBy: { field: CREATED_AT, direction: ASC }) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number
        body
        state
        isDraft
        baseRefName
        headRefName
        headRefOid
        isCrossRepository
        headRepositoryOwner { login }
        createdAt
        mergedAt
        mergeCommit { oid }
        author { login }
        mergedBy { login }
        timelineItems(last: 1, itemTypes: [READY_FOR_REVIEW_EVENT]) {
          nodes { ... on ReadyForReviewEvent { createdAt } }
        }
      }
    }
  }
}`;

interface ListedPull {
  number: number;
  body: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  isDraft: boolean;
  baseRefName: string;
  headRefName: string;
  headRefOid: string;
  isCrossRepository: boolean;
  /** Null when the fork was deleted. */
  headRepositoryOwner: { login: string } | null;
  createdAt: string;
  mergedAt: string | null;
  /** Null when the account was deleted. */
  author: { login: string } | null;
  mergedBy: { login: string } | null;
  mergeCommit: { oid: string } | null;
  timelineItems: { nodes: Array<{ createdAt?: string } | null> };
}

interface ListedPulls {
  repository: {
    pullRequests: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ListedPull[] };
  };
}

function fromListedPull(raw: ListedPull): Pull {
  const merged = raw.state === "MERGED";
  return {
    number: raw.number,
    body: raw.body,
    author: raw.author?.login ?? "",
    state: merged ? "merged" : raw.state === "CLOSED" ? "closed" : "open",
    draft: raw.isDraft,
    base: raw.baseRefName,
    head: raw.isCrossRepository ? `${raw.headRepositoryOwner?.login ?? ""}:${raw.headRefName}` : raw.headRefName,
    headCommit: raw.headRefOid,
    createdAt: raw.createdAt,
    readyAt: raw.timelineItems.nodes[0]?.createdAt ?? null,
    mergedAt: raw.mergedAt,
    mergedBy: merged ? (raw.mergedBy?.login ?? "") : null,
    mergeCommit: merged ? (raw.mergeCommit?.oid ?? null) : null,
  };
}

interface RawCommit {
  sha: string;
  commit: { message: string; committer?: { date?: string } | null; author?: { date?: string } | null };
  parents: unknown[];
}

function toCommit(raw: RawCommit): Commit {
  return {
    sha: raw.sha,
    message: raw.commit.message,
    committedAt: raw.commit.committer?.date ?? raw.commit.author?.date ?? "",
    parents: raw.parents.length,
  };
}

const MARK_PULL_READY = `mutation ($id: ID!) {
  markPullRequestReadyForReview(input: { pullRequestId: $id }) {
    pullRequest { number }
  }
}`;

const LIST_CHECKS = `query ($owner: String!, $name: String!, $commit: GitObjectID!, $after: String) {
  repository(owner: $owner, name: $name) {
    object(oid: $commit) {
      ... on Commit {
        statusCheckRollup {
          contexts(first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes {
              __typename
              ... on CheckRun { name status conclusion detailsUrl title }
              ... on StatusContext { context state targetUrl description }
            }
          }
        }
      }
    }
  }
}`;

type ListedCheck =
  | {
      __typename: "CheckRun";
      name: string;
      status: string;
      conclusion: string | null;
      detailsUrl: string | null;
      title: string | null;
    }
  | {
      __typename: "StatusContext";
      context: string;
      state: string;
      targetUrl: string | null;
      description: string | null;
    };

interface ListedChecks {
  repository: {
    /** Null for a commit GitHub doesn't hold. */
    object: {
      /** Null for a commit nothing has reported on. */
      statusCheckRollup?: {
        contexts: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Array<ListedCheck | null> };
      } | null;
    } | null;
  };
}

function fromListedCheck(raw: ListedCheck): CommitCheck {
  if (raw.__typename === "CheckRun") {
    const completed = raw.status === "COMPLETED";
    return {
      name: raw.name,
      completed,
      conclusion: completed ? (raw.conclusion ?? "").toLowerCase() : null,
      url: raw.detailsUrl,
      summary: raw.title,
    };
  }
  // A commit status has no word for "completed": it is pending until it says how it ended.
  const completed = raw.state !== "PENDING" && raw.state !== "EXPECTED";
  return {
    name: raw.context,
    completed,
    conclusion: completed ? raw.state.toLowerCase() : null,
    url: raw.targetUrl,
    summary: raw.description,
  };
}

/**
 * A file at the head of the default branch, the last commit there that changed it, and the pull
 * requests that commit came through. One request, so the three are read at the same moment.
 */
const PUBLISHED_FILE = `query ($owner: String!, $name: String!, $path: String!, $expression: String!) {
  repository(owner: $owner, name: $name) {
    nameWithOwner
    defaultBranchRef {
      name
      target {
        ... on Commit {
          history(first: 1, path: $path) {
            nodes {
              author { user { login } }
              associatedPullRequests(first: 20) {
                nodes { merged baseRefName mergedBy { login } baseRepository { nameWithOwner } }
              }
            }
          }
        }
      }
    }
    object(expression: $expression) {
      ... on Blob { text isTruncated }
    }
  }
}`;

interface PublishedAnswer {
  repository: {
    nameWithOwner: string;
    /** Null in a repository without a commit. */
    defaultBranchRef: {
      name: string;
      target: {
        history?: {
          nodes: Array<{
            author: { user: { login: string } | null } | null;
            associatedPullRequests: {
              nodes: Array<{
                merged: boolean;
                baseRefName: string;
                mergedBy: { login: string } | null;
                baseRepository: { nameWithOwner: string } | null;
              }>;
            } | null;
          }>;
        };
      } | null;
    } | null;
    /** Null when the branch has no such file; `text` is null for a file that isn't text. */
    object: { text?: string | null; isTruncated?: boolean } | null;
  };
}

function toPublished(answer: PublishedAnswer): PublishedDocument | undefined {
  const { defaultBranchRef: branch, object: file, nameWithOwner } = answer.repository;
  const change = branch?.target?.history?.nodes[0];
  if (!branch || !change || typeof file?.text !== "string") return undefined;
  if (file.isTruncated) throw new GitHubError(422, "GitHub answered with part of the file only: it is too large.");
  // A commit can also sit in pull requests that aren't how it reached this branch: one still
  // open, or one merged into another branch or another repository.
  const merged = (change.associatedPullRequests?.nodes ?? []).find(
    (pull) =>
      pull.merged &&
      pull.baseRefName === branch.name &&
      pull.baseRepository?.nameWithOwner.toLowerCase() === nameWithOwner.toLowerCase(),
  );
  return {
    branch: branch.name,
    text: file.text,
    author: change.author?.user?.login ?? "",
    // A merged pull request whose merger's account is gone is still a pull request.
    mergedBy: merged ? (merged.mergedBy?.login ?? "") : undefined,
  };
}

const header = (headers: Record<string, unknown> | undefined, name: string): number | undefined => {
  const value = headers?.[name];
  const number = value === undefined || value === "" ? Number.NaN : Number(value);
  return Number.isFinite(number) ? number : undefined;
};

/** Turns Octokit's error into ours. The message is GitHub's own; it never holds the token. */
function toGitHubError(error: unknown): unknown {
  if (!(error instanceof Error)) return error;
  if ("errors" in error && Array.isArray(error.errors)) return fromGraphQL(error, error.errors);
  if (!("status" in error) || typeof error.status !== "number") return error;
  const response =
    "response" in error ? (error.response as { headers?: Record<string, unknown> } | undefined) : undefined;
  const headers = response?.headers;
  return new GitHubError(error.status, `GitHub answered ${error.status}: ${error.message}`, {
    retryAfter: header(headers, "retry-after"),
    remaining: header(headers, "x-ratelimit-remaining"),
    reset: header(headers, "x-ratelimit-reset"),
  });
}

/** The GraphQL API answers 200 and lists what went wrong. Each kind is given the status REST would use. */
function fromGraphQL(error: Error, errors: Array<{ type?: unknown; message?: unknown }>): GitHubError {
  const types = errors.map((each) => each.type);
  const limited = types.includes("RATE_LIMITED");
  const status = limited || types.includes("FORBIDDEN") ? 403 : types.includes("NOT_FOUND") ? 404 : 422;
  const headers = "headers" in error ? (error.headers as Record<string, unknown> | undefined) : undefined;
  const message = errors.map((each) => String(each.message)).join(" ");
  return new GitHubError(status, `GitHub answered: ${message}`, {
    retryAfter: header(headers, "retry-after"),
    remaining: limited ? 0 : header(headers, "x-ratelimit-remaining"),
    reset: header(headers, "x-ratelimit-reset"),
  });
}

async function call<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    throw toGitHubError(error);
  }
}

async function orWhenMissing<T, F>(request: () => Promise<T>, fallback: F): Promise<T | F> {
  try {
    return await call(request);
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) return fallback;
    throw error;
  }
}

export function octokitClient(options: OctokitClientOptions): GitHubClient {
  const [owner = "", repo = ""] = options.repository.split("/");
  const fetchImpl = options.fetch ?? fetch;
  // Octokit prints every request that fails, including the 404s this client asks for on purpose.
  // A failure reaches the caller as a GitHubError instead.
  const log = { debug: quiet, info: quiet, warn: options.warn ?? quiet, error: quiet };
  const octokit = new Octokit({
    auth: options.token,
    userAgent: `hum/${HUM_VERSION}`,
    log,
    request: {
      log,
      // A request GitHub never answers would hang the command. Octokit reports a timeout as a
      // status 500, which is tried again.
      fetch: (url: string | URL | Request, init?: RequestInit) =>
        fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }),
    },
  });
  octokit.hook.before("request", (request) => {
    request.headers["x-github-api-version"] = API_VERSION;
  });
  const { issues } = octokit.rest;
  const at = (issue_number: number) => ({ owner, repo, issue_number });

  return {
    repository: options.repository,

    viewer: () => call(async () => (await octokit.rest.users.getAuthenticated()).data.login),

    ownerKind: () =>
      call(async () => {
        const { data } = await octokit.rest.repos.get({ owner, repo });
        return data.owner.type === "Organization" ? "organization" : "user";
      }),

    // GitHub answers 404 for a name that isn't a user's, such as a deleted account.
    permission: (login) =>
      orWhenMissing(async (): Promise<Permission> => {
        const { data } = await octokit.rest.repos.getCollaboratorPermissionLevel({ owner, repo, username: login });
        return data.permission === "admin" || data.permission === "write" || data.permission === "read"
          ? data.permission
          : "none";
      }, "none"),

    publishedFile: (path) =>
      call(async () => {
        const answer: PublishedAnswer = await octokit.graphql(PUBLISHED_FILE, {
          owner,
          name: repo,
          path,
          expression: `HEAD:${path}`,
        });
        return toPublished(answer);
      }),

    defaultBranch: () =>
      call(async () => {
        const { data } = await octokit.rest.repos.get({ owner, repo });
        return data.default_branch || undefined;
      }),

    listPulls: () =>
      call(async () => {
        const all: Pull[] = [];
        for (let after: string | null = null; ; ) {
          const page: ListedPulls = await octokit.graphql(LIST_PULLS, { owner, name: repo, after });
          const { nodes, pageInfo } = page.repository.pullRequests;
          all.push(...nodes.map(fromListedPull));
          if (!pageInfo.hasNextPage || pageInfo.endCursor === null) return all;
          after = pageInfo.endCursor;
        }
      }),

    listPullFiles: (number) =>
      call(async () => {
        const all = await octokit.paginate(octokit.rest.pulls.listFiles, {
          owner,
          repo,
          pull_number: number,
          per_page: 100,
        });
        return all.flatMap((file) =>
          file.previous_filename ? [file.previous_filename, file.filename] : [file.filename],
        );
      }),

    listPullCommits: (number) =>
      call(async () => {
        const all = await octokit.paginate(octokit.rest.pulls.listCommits, {
          owner,
          repo,
          pull_number: number,
          per_page: 100,
        });
        return all.map(toCommit);
      }),

    listPullReviews: (number) =>
      call(async () => {
        const all = await octokit.paginate(octokit.rest.pulls.listReviews, {
          owner,
          repo,
          pull_number: number,
          per_page: 100,
        });
        return all.map((review) => ({
          author: review.user?.login ?? "",
          state: review.state,
          submittedAt: review.submitted_at ?? null,
        }));
      }),

    // Without a branch, GitHub lists the default one's commits, newest first.
    listCommits: (since) =>
      call(async () => {
        const all = await octokit.paginate(octokit.rest.repos.listCommits, { owner, repo, since, per_page: 100 });
        return all.map(toCommit).reverse();
      }),

    createPull: ({ head, base, title, body, draft }) =>
      call(async () => {
        const { data } = await octokit.rest.pulls.create({ owner, repo, head, base, title, body, draft });
        return {
          number: data.number,
          body: data.body ?? "",
          author: data.user?.login ?? "",
          state: "open",
          draft: data.draft ?? false,
          base: data.base.ref,
          head: data.head.ref,
          headCommit: data.head.sha,
          createdAt: data.created_at,
          readyAt: null,
          mergedAt: null,
          mergedBy: null,
          mergeCommit: null,
        };
      }),

    updatePull: (number, { body }) =>
      call(async () => {
        await octokit.rest.pulls.update({ owner, repo, pull_number: number, body });
      }),

    // The REST API can't take a pull request out of draft, and the mutation wants GitHub's own ID.
    markPullReady: (number) =>
      call(async () => {
        const { data } = await octokit.rest.pulls.get({ owner, repo, pull_number: number });
        if (!data.draft) return;
        await octokit.graphql(MARK_PULL_READY, { id: data.node_id });
      }),

    listChecks: (commit) =>
      call(async () => {
        const all: CommitCheck[] = [];
        for (let after: string | null = null; ; ) {
          const page: ListedChecks = await octokit.graphql(LIST_CHECKS, { owner, name: repo, commit, after });
          const contexts = page.repository.object?.statusCheckRollup?.contexts;
          if (!contexts) return all;
          all.push(...contexts.nodes.flatMap((node) => (node ? [fromListedCheck(node)] : [])));
          if (!contexts.pageInfo.hasNextPage || contexts.pageInfo.endCursor === null) return all;
          after = contexts.pageInfo.endCursor;
        }
      }),

    listIssues: () =>
      call(async () => {
        const all: Issue[] = [];
        for (let after: string | null = null; ; ) {
          const page: ListedPage = await octokit.graphql(LIST_ISSUES, {
            owner,
            name: repo,
            after,
            since: options.since ?? null,
          });
          const { nodes, pageInfo } = page.repository.issues;
          all.push(...nodes.map(fromListed));
          if (!pageInfo.hasNextPage || pageInfo.endCursor === null) return all;
          after = pageInfo.endCursor;
        }
      }),

    getIssue: (number) => call(async () => toIssue((await issues.get(at(number))).data)),

    createIssue: ({ title, body }) =>
      call(async () => toIssue((await issues.create({ owner, repo, title, body })).data)),

    updateIssue: (number, changes) =>
      call(async () => {
        await issues.update({
          ...at(number),
          ...(changes.title === undefined ? {} : { title: changes.title }),
          ...(changes.body === undefined ? {} : { body: changes.body }),
          ...(changes.state === undefined ? {} : { state: changes.state }),
          ...(changes.stateReason === undefined ? {} : { state_reason: changes.stateReason }),
        });
      }),

    listComments: (number) =>
      call(async () => {
        const all = await octokit.paginate(issues.listComments, { ...at(number), per_page: 100 });
        return all.map((comment) => ({
          id: comment.id,
          author: comment.user?.login ?? "",
          body: comment.body ?? "",
        }));
      }),

    createComment: (number, body) =>
      call(async () => {
        await issues.createComment({ ...at(number), body });
      }),

    updateComment: (id, body) =>
      call(async () => {
        await issues.updateComment({ owner, repo, comment_id: id, body });
      }),

    hasLabel: (name) =>
      orWhenMissing(async () => {
        await issues.getLabel({ owner, repo, name });
        return true;
      }, false),

    createLabel: (label) =>
      call(async () => {
        await issues.createLabel({ owner, repo, ...label });
      }),

    listLabelEvents: (number) =>
      call(async () => {
        const all = await octokit.paginate(issues.listEvents, { ...at(number), per_page: 100 });
        return all.flatMap((event) => {
          if (event.event !== "labeled" && event.event !== "unlabeled") return [];
          const label = "label" in event ? event.label?.name : undefined;
          if (!label) return [];
          return [{ label, actor: event.actor?.login ?? "", added: event.event === "labeled" }];
        });
      }),

    addLabels: (number, names) =>
      call(async () => {
        await issues.addLabels({ ...at(number), labels: names });
      }),

    removeLabel: (number, name) =>
      call(async () => {
        await issues.removeLabel({ ...at(number), name });
      }),

    addAssignees: (number, logins) =>
      call(async () => {
        await issues.addAssignees({ ...at(number), assignees: logins });
      }),

    listSubIssues: (parent) =>
      call(async () => {
        const all = await octokit.paginate(issues.listSubIssues, { ...at(parent), per_page: 100 });
        return all.map(toLink);
      }),

    parentOf: (number) => orWhenMissing(async () => toLink((await issues.getParent(at(number))).data), undefined),

    addSubIssue: (parent, childId) =>
      call(async () => {
        await issues.addSubIssue({ ...at(parent), sub_issue_id: childId, replace_parent: true });
      }),

    removeSubIssue: (parent, childId) =>
      call(async () => {
        await issues.removeSubIssue({ ...at(parent), sub_issue_id: childId });
      }),

    listBlockedBy: (number) =>
      call(async () => {
        const all = await octokit.paginate(issues.listDependenciesBlockedBy, { ...at(number), per_page: 100 });
        return all.map(toLink);
      }),

    addBlockedBy: (number, blockerId) =>
      call(async () => {
        await issues.addBlockedByDependency({ ...at(number), issue_id: blockerId });
      }),

    removeBlockedBy: (number, blockerId) =>
      call(async () => {
        await issues.removeDependencyBlockedBy({ ...at(number), issue_id: blockerId });
      }),
  };
}
