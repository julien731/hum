// The real GitHub client, with the network replaced: what it asks GitHub for, and how it turns the
// answers into the plain shapes the adapter reads. No request leaves the machine.

import { describe, expect, it } from "vitest";
import { GitHubError } from "../../../src/control-room/github/client.js";
import { API_VERSION, octokitClient } from "../../../src/control-room/github/octokit.js";

interface Sent {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
  authorization: string | null;
  userAgent: string | null;
  apiVersion: string | null;
}

interface Answer {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** A client whose requests are answered by `answer` instead of GitHub. */
function setup(answer: (sent: Sent) => Answer) {
  const sent: Sent[] = [];
  const warnings: string[] = [];
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const request: Sent = {
      method: init?.method ?? "GET",
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      authorization: headers.get("authorization"),
      userAgent: headers.get("user-agent"),
      apiVersion: headers.get("x-github-api-version"),
    };
    sent.push(request);
    const { status = 200, body, headers: extra = {} } = answer(request);
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...extra },
    });
  }) as typeof fetch;
  const client = octokitClient({
    token: "test-token",
    repository: "olive/recipe-box",
    fetch: fakeFetch,
    warn: (message) => warnings.push(message),
  });
  return { client, sent, warnings };
}

const rawIssue = (number: number, extra: object = {}) => ({
  id: 5000 + number,
  number,
  title: `Issue ${number}`,
  body: "Text",
  user: { login: "olive" },
  state: "open",
  state_reason: null,
  labels: [],
  assignees: [],
  comments: 0,
  repository_url: "https://api.github.com/repos/olive/recipe-box",
  ...extra,
});

/** An issue as the GraphQL list returns it. */
const listedIssue = (number: number, extra: object = {}) => ({
  fullDatabaseId: String(5000 + number),
  number,
  title: `Issue ${number}`,
  body: "Text",
  state: "OPEN",
  stateReason: null,
  author: { login: "olive" },
  labels: { nodes: [] },
  assignees: { nodes: [] },
  comments: { totalCount: 0 },
  ...extra,
});

describe("the Octokit client", () => {
  it("lists every issue, oldest first, page after page, through the GraphQL API", async () => {
    const page = (nodes: object[], next: string | null) => ({
      body: { data: { repository: { issues: { pageInfo: { hasNextPage: next !== null, endCursor: next }, nodes } } } },
    });
    const { client, sent } = setup(({ body }) =>
      (body as { variables: { after: string | null } }).variables.after === "cursor-1"
        ? page([listedIssue(3, { state: "CLOSED", stateReason: "NOT_PLANNED", comments: { totalCount: 2 } })], null)
        : page(
            [
              listedIssue(1, {
                body: "",
                author: null,
                labels: { nodes: [{ name: "hum:blocked" }, { name: "bug" }] },
                assignees: { nodes: [{ login: "colin" }] },
              }),
            ],
            "cursor-1",
          ),
    );

    const issues = await client.listIssues();

    expect(issues).toEqual([
      {
        id: 5001,
        number: 1,
        title: "Issue 1",
        body: "",
        author: "",
        state: "open",
        stateReason: null,
        labels: ["hum:blocked", "bug"],
        assignees: ["colin"],
        comments: 0,
      },
      {
        id: 5003,
        number: 3,
        title: "Issue 3",
        body: "Text",
        author: "olive",
        state: "closed",
        stateReason: "not_planned",
        labels: [],
        assignees: [],
        comments: 2,
      },
    ]);
    expect(sent.map(({ method, path }) => [method, path])).toEqual([
      ["POST", "/graphql"],
      ["POST", "/graphql"],
    ]);
    const asked = sent.map(({ body }) => body as { query: string; variables: object });
    // Oldest first, and never the REST list, which is late to show a new issue.
    expect(asked[0]?.query).toContain("orderBy: { field: CREATED_AT, direction: ASC }");
    expect(asked.map(({ variables }) => variables)).toEqual([
      { owner: "olive", name: "recipe-box", after: null, since: null },
      { owner: "olive", name: "recipe-box", after: "cursor-1", since: null },
    ]);
  });

  it("keeps an issue's ID whole when it no longer fits in 32 bits", async () => {
    const { client } = setup(() => ({
      body: {
        data: {
          repository: {
            issues: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [listedIssue(1, { fullDatabaseId: "6966663784" })],
            },
          },
        },
      },
    }));
    expect((await client.listIssues())[0]?.id).toBe(6966663784);
  });

  it("sends the token as the request's authorization and names itself, nothing more", async () => {
    const { client, sent } = setup(() => ({ body: { login: "olive" } }));
    expect(await client.viewer()).toBe("olive");
    expect(sent[0]).toMatchObject({ path: "/user", authorization: "token test-token" });
    expect(sent[0]?.userAgent).toMatch(/^hum\/\S+ /);
  });

  it("asks for the version of GitHub's API it was written for, on every request", async () => {
    const { client, sent } = setup(({ method }) => ({ body: method === "GET" ? { login: "olive" } : rawIssue(1) }));
    await client.viewer();
    await client.createIssue({ title: "Issue 1", body: "Text" });
    expect(sent.map((request) => request.apiVersion)).toEqual([API_VERSION, API_VERSION]);
  });

  it("passes on GitHub's deprecation notices and prints nothing itself", async () => {
    const { client, warnings } = setup(({ path }) =>
      path === "/user"
        ? { body: { login: "olive" }, headers: { deprecation: "true", sunset: "Fri, 10 Mar 2028 00:00:00 GMT" } }
        : { status: 404, body: { message: "Not Found" } },
    );
    const printed: unknown[] = [];
    const original = { warn: console.warn, error: console.error };
    console.warn = (...args) => printed.push(args);
    console.error = (...args) => printed.push(args);
    try {
      await client.viewer();
      expect(await client.hasLabel("hum:blocked")).toBe(false);
    } finally {
      Object.assign(console, original);
    }
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("10 Mar 2028");
    expect(printed).toEqual([]);
  });

  it("reads who owns the repository, and what a person may do in it", async () => {
    const { client } = setup(({ path }) => {
      if (path === "/repos/olive/recipe-box") return { body: { owner: { login: "olive", type: "Organization" } } };
      if (path.endsWith("/collaborators/colin/permission")) return { body: { permission: "write" } };
      if (path.endsWith("/collaborators/ghost/permission"))
        return { status: 404, body: { message: "ghost is not a user" } };
      return { status: 403, body: { message: "Must have push access to view collaborator permission." } };
    });

    expect(await client.ownerKind()).toBe("organization");
    expect(await client.permission("colin")).toBe("write");
    expect(await client.permission("ghost")).toBe("none");
    await expect(client.permission("tess")).rejects.toMatchObject({
      name: "GitHubError",
      status: 403,
      message: "GitHub answered 403: Must have push access to view collaborator permission.",
    });
  });

  it("keeps only the label events, with who made each one", async () => {
    const { client } = setup(() => ({
      body: [
        { event: "labeled", actor: { login: "tess" }, label: { name: "hum:blocked" } },
        { event: "assigned", actor: { login: "olive" } },
        { event: "unlabeled", actor: { login: "olive" }, label: { name: "hum:blocked" } },
        { event: "labeled", actor: null, label: { name: "bug" } },
      ],
    }));

    expect(await client.listLabelEvents(4)).toEqual([
      { label: "hum:blocked", actor: "tess", added: true },
      { label: "hum:blocked", actor: "olive", added: false },
      { label: "bug", actor: "", added: true },
    ]);
  });

  it("names the issues an issue is linked to by their repository", async () => {
    const elsewhere = { id: 9001, number: 7, repository_url: "https://api.github.com/repos/olive/pantry" };
    const { client, sent } = setup(({ path }) =>
      path.endsWith("/parent")
        ? { status: 404, body: { message: "No parent issue found" } }
        : { body: [rawIssue(2), elsewhere] },
    );

    expect(await client.listBlockedBy(3)).toEqual([
      { id: 5002, number: 2, repository: "olive/recipe-box" },
      { id: 9001, number: 7, repository: "olive/pantry" },
    ]);
    expect(await client.listSubIssues(1)).toHaveLength(2);
    expect(await client.parentOf(3)).toBeUndefined();
    expect(sent.map((request) => request.path)).toEqual([
      "/repos/olive/recipe-box/issues/3/dependencies/blocked_by",
      "/repos/olive/recipe-box/issues/1/sub_issues",
      "/repos/olive/recipe-box/issues/3/parent",
    ]);
  });

  it("says whether the repository has a label", async () => {
    const { client } = setup(({ path }) =>
      path.endsWith("/labels/hum%3Ablocked")
        ? { body: { name: "hum:blocked" } }
        : { status: 404, body: { message: "Not Found" } },
    );
    expect(await client.hasLabel("hum:blocked")).toBe(true);
    expect(await client.hasLabel("hum:needs-you")).toBe(false);
  });

  it("reads an issue's comments, each with the ID that edits it", async () => {
    const { client, sent } = setup(() => ({
      body: [
        { id: 9001, user: { login: "olive" }, body: "Hello" },
        { id: 9002, user: null, body: null },
      ],
    }));

    expect(await client.listComments(9)).toEqual([
      { id: 9001, author: "olive", body: "Hello" },
      { id: 9002, author: "", body: "" },
    ]);
    expect(sent.map(({ method, path }) => [method, path])).toEqual([
      ["GET", "/repos/olive/recipe-box/issues/9/comments"],
    ]);
  });

  it("makes each change with the request GitHub expects", async () => {
    const { client, sent } = setup(({ method }) =>
      method === "POST" ? { status: 201, body: rawIssue(9) } : { body: rawIssue(9) },
    );

    expect(await client.createIssue({ title: "SL-1: Build a list", body: "Body" })).toMatchObject({
      id: 5009,
      number: 9,
    });
    await client.updateIssue(9, { state: "closed", stateReason: "not_planned" });
    await client.updateIssue(9, { title: "New" });
    await client.createComment(9, "Hello");
    await client.updateComment(9001, "Hello again");
    await client.createLabel({ name: "hum:blocked", color: "d1242f", description: "Hum: blocked" });
    await client.addLabels(9, ["hum:blocked"]);
    await client.removeLabel(9, "hum:blocked");
    await client.addAssignees(9, ["olive"]);
    await client.addSubIssue(1, 5009);
    await client.removeSubIssue(1, 5009);
    await client.addBlockedBy(9, 5002);
    await client.removeBlockedBy(9, 5002);

    const base = "/repos/olive/recipe-box";
    expect(sent.map(({ method, path, body }) => [method, path.replace(base, ""), body])).toEqual([
      ["POST", "/issues", { title: "SL-1: Build a list", body: "Body" }],
      ["PATCH", "/issues/9", { state: "closed", state_reason: "not_planned" }],
      ["PATCH", "/issues/9", { title: "New" }],
      ["POST", "/issues/9/comments", { body: "Hello" }],
      ["PATCH", "/issues/comments/9001", { body: "Hello again" }],
      ["POST", "/labels", { name: "hum:blocked", color: "d1242f", description: "Hum: blocked" }],
      ["POST", "/issues/9/labels", { labels: ["hum:blocked"] }],
      ["DELETE", "/issues/9/labels/hum%3Ablocked", undefined],
      ["POST", "/issues/9/assignees", { assignees: ["olive"] }],
      // Taking the issue from another parent if it has one.
      ["POST", "/issues/1/sub_issues", { sub_issue_id: 5009, replace_parent: true }],
      ["DELETE", "/issues/1/sub_issue", { sub_issue_id: 5009 }],
      ["POST", "/issues/9/dependencies/blocked_by", { issue_id: 5002 }],
      ["DELETE", "/issues/9/dependencies/blocked_by/5002", undefined],
    ]);
  });

  describe("pull requests", () => {
    const listedPull = (number: number, extra: object = {}) => ({
      number,
      body: "Text",
      state: "OPEN",
      isDraft: false,
      baseRefName: "main",
      headRefName: `patch-${number}`,
      headRefOid: `${number}f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c`,
      isCrossRepository: false,
      headRepositoryOwner: { login: "olive" },
      createdAt: "2026-01-05T09:00:00Z",
      mergedAt: null,
      mergeCommit: null,
      author: { login: "olive" },
      mergedBy: null,
      timelineItems: { nodes: [] },
      ...extra,
    });
    const page = (nodes: object[], next: string | null) => ({
      body: {
        data: { repository: { pullRequests: { pageInfo: { hasNextPage: next !== null, endCursor: next }, nodes } } },
      },
    });

    it("are listed oldest first, page after page, whatever their state", async () => {
      const { client, sent } = setup(({ body }) =>
        (body as { variables: { after: string | null } }).variables.after === "cursor-1"
          ? page(
              [
                listedPull(3, {
                  state: "MERGED",
                  mergedAt: "2026-01-05T11:00:00Z",
                  mergedBy: { login: "colin" },
                  mergeCommit: { oid: "7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b" },
                  timelineItems: { nodes: [{ createdAt: "2026-01-05T10:00:00Z" }] },
                }),
                listedPull(4, { state: "MERGED", mergedAt: "2026-01-05T12:00:00Z", author: null }),
              ],
              null,
            )
          : page(
              [
                listedPull(1, { isDraft: true, baseRefName: "feat/lists", headRefName: "hum/SL-1" }),
                listedPull(2, {
                  state: "CLOSED",
                  headRefName: "hum/SL-1",
                  isCrossRepository: true,
                  headRepositoryOwner: { login: "mallory" },
                }),
              ],
              "cursor-1",
            ),
      );

      const pulls = await client.listPulls();

      const open = {
        body: "Text",
        author: "olive",
        state: "open",
        draft: false,
        base: "main",
        createdAt: "2026-01-05T09:00:00Z",
        readyAt: null,
        mergedAt: null,
        mergedBy: null,
        mergeCommit: null,
      };
      const commit = (number: number) => `${number}f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c`;
      expect(pulls).toEqual([
        { ...open, number: 1, draft: true, base: "feat/lists", head: "hum/SL-1", headCommit: commit(1) },
        // From a fork: the same branch name in someone else's repository isn't the project's branch.
        { ...open, number: 2, state: "closed", head: "mallory:hum/SL-1", headCommit: commit(2) },
        {
          ...open,
          number: 3,
          head: "patch-3",
          headCommit: commit(3),
          state: "merged",
          readyAt: "2026-01-05T10:00:00Z",
          mergedAt: "2026-01-05T11:00:00Z",
          mergedBy: "colin",
          mergeCommit: "7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b",
        },
        // Merged by an account that no longer exists: still merged, by nobody Hum can name.
        {
          ...open,
          number: 4,
          head: "patch-4",
          headCommit: commit(4),
          author: "",
          state: "merged",
          mergedAt: "2026-01-05T12:00:00Z",
          mergedBy: "",
        },
      ]);
      const asked = sent.map(({ body }) => body as { query: string; variables: object });
      expect(asked[0]?.query).toContain("orderBy: { field: CREATED_AT, direction: ASC }");
      expect(asked[0]?.query).toContain("READY_FOR_REVIEW_EVENT");
      expect(asked[0]?.query).toContain("headRefOid");
      expect(asked[0]?.query).toContain("mergeCommit { oid }");
      expect(asked.map(({ variables }) => variables)).toEqual([
        { owner: "olive", name: "recipe-box", after: null },
        { owner: "olive", name: "recipe-box", after: "cursor-1" },
      ]);
    });

    it("come with the files they change, a renamed file under both its names", async () => {
      const { client, sent } = setup(() => ({
        body: [
          { filename: "src/lists/list.ts", status: "modified" },
          { filename: "src/lists/units.ts", previous_filename: "src/units.ts", status: "renamed" },
        ],
      }));

      expect(await client.listPullFiles(12)).toEqual(["src/lists/list.ts", "src/units.ts", "src/lists/units.ts"]);
      expect(sent.map(({ method, path }) => [method, path])).toEqual([
        ["GET", "/repos/olive/recipe-box/pulls/12/files"],
      ]);
    });

    const rawCommit = (sha: string, extra: { message?: string; date?: string; parents?: number } = {}) => ({
      sha,
      commit: { message: extra.message ?? "Work", committer: { date: extra.date ?? "2026-01-05T09:30:00Z" } },
      parents: Array.from({ length: extra.parents ?? 1 }, (_, n) => ({ sha: `p${n}` })),
    });

    it("come with their commits, each with when it was made and how many parents it has", async () => {
      const { client, sent } = setup(() => ({
        body: [
          rawCommit("1a2b3c4", { message: "feat: the list" }),
          rawCommit("5d6e7f8", { message: "Merge branch 'main'", date: "2026-01-05T10:00:00Z", parents: 2 }),
          {
            sha: "9a8b7c6",
            commit: { message: "fix", committer: null, author: { date: "2026-01-05T11:00:00Z" } },
            parents: [],
          },
        ],
      }));

      expect(await client.listPullCommits(12)).toEqual([
        { sha: "1a2b3c4", message: "feat: the list", committedAt: "2026-01-05T09:30:00Z", parents: 1 },
        { sha: "5d6e7f8", message: "Merge branch 'main'", committedAt: "2026-01-05T10:00:00Z", parents: 2 },
        { sha: "9a8b7c6", message: "fix", committedAt: "2026-01-05T11:00:00Z", parents: 0 },
      ]);
      expect(sent.map(({ method, path }) => [method, path])).toEqual([
        ["GET", "/repos/olive/recipe-box/pulls/12/commits"],
      ]);
    });

    it("come with their reviews, in GitHub's words, whoever left them", async () => {
      const { client, sent } = setup(() => ({
        body: [
          { user: { login: "colin" }, state: "CHANGES_REQUESTED", submitted_at: "2026-01-05T10:00:00Z" },
          { user: null, state: "APPROVED", submitted_at: "2026-01-05T11:00:00Z" },
          { user: { login: "olive" }, state: "PENDING" },
        ],
      }));

      expect(await client.listPullReviews(12)).toEqual([
        { author: "colin", state: "CHANGES_REQUESTED", submittedAt: "2026-01-05T10:00:00Z" },
        { author: "", state: "APPROVED", submittedAt: "2026-01-05T11:00:00Z" },
        { author: "olive", state: "PENDING", submittedAt: null },
      ]);
      expect(sent.map(({ method, path }) => [method, path])).toEqual([
        ["GET", "/repos/olive/recipe-box/pulls/12/reviews"],
      ]);
    });

    it("are merged into a branch whose commits since a moment are listed oldest first", async () => {
      const { client, sent } = setup(() => ({
        body: [
          rawCommit("5d6e7f8", { message: 'Revert "feat: the list"', date: "2026-01-06T10:00:00Z" }),
          rawCommit("1a2b3c4", { message: "feat: the list", date: "2026-01-05T10:00:00Z", parents: 2 }),
        ],
      }));

      expect(await client.listCommits("2026-01-05T00:00:00Z")).toEqual([
        { sha: "1a2b3c4", message: "feat: the list", committedAt: "2026-01-05T10:00:00Z", parents: 2 },
        { sha: "5d6e7f8", message: 'Revert "feat: the list"', committedAt: "2026-01-06T10:00:00Z", parents: 1 },
      ]);
      expect(sent.map(({ method, path, query }) => [method, path, query.since])).toEqual([
        ["GET", "/repos/olive/recipe-box/commits", "2026-01-05T00:00:00Z"],
      ]);
    });

    it("are merged into the branch the repository names as its default", async () => {
      const { client } = setup(() => ({ body: { owner: { login: "olive", type: "User" }, default_branch: "trunk" } }));

      expect(await client.defaultBranch()).toBe("trunk");
    });

    it("are opened from a branch of the repository, as drafts when asked", async () => {
      const { client, sent } = setup(() => ({
        status: 201,
        body: {
          number: 12,
          body: "The evidence.",
          user: { login: "olive" },
          state: "open",
          draft: true,
          base: { ref: "main" },
          head: { ref: "hum/SL-1", sha: "3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c" },
          created_at: "2026-01-05T09:00:00Z",
        },
      }));

      const pull = await client.createPull({
        head: "hum/SL-1",
        base: "main",
        title: "SL-1: Build a list from recipes",
        body: "The evidence.",
        draft: true,
      });

      expect(pull).toEqual({
        number: 12,
        body: "The evidence.",
        author: "olive",
        state: "open",
        draft: true,
        base: "main",
        head: "hum/SL-1",
        headCommit: "3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c",
        createdAt: "2026-01-05T09:00:00Z",
        readyAt: null,
        mergedAt: null,
        mergedBy: null,
        mergeCommit: null,
      });
      expect(sent.map(({ method, path, body }) => [method, path, body])).toEqual([
        [
          "POST",
          "/repos/olive/recipe-box/pulls",
          {
            head: "hum/SL-1",
            base: "main",
            title: "SL-1: Build a list from recipes",
            body: "The evidence.",
            draft: true,
          },
        ],
      ]);
    });

    it("have their description replaced, and nothing else", async () => {
      const { client, sent } = setup(() => ({ body: { number: 12 } }));

      await client.updatePull(12, { body: "New evidence." });

      expect(sent.map(({ method, path, body }) => [method, path, body])).toEqual([
        ["PATCH", "/repos/olive/recipe-box/pulls/12", { body: "New evidence." }],
      ]);
    });

    it("are marked ready for review through the GraphQL API, by GitHub's own ID", async () => {
      const { client, sent } = setup(({ method }) =>
        method === "GET"
          ? { body: { number: 12, node_id: "PR_kwDOabc", draft: true } }
          : { body: { data: { markPullRequestReadyForReview: { pullRequest: { number: 12 } } } } },
      );

      await client.markPullReady(12);

      expect(sent.map(({ method, path }) => [method, path])).toEqual([
        ["GET", "/repos/olive/recipe-box/pulls/12"],
        ["POST", "/graphql"],
      ]);
      const asked = sent[1]?.body as { query: string; variables: object };
      expect(asked.query).toContain("markPullRequestReadyForReview(input: { pullRequestId: $id })");
      expect(asked.variables).toEqual({ id: "PR_kwDOabc" });
    });

    it("are left alone when asked to be ready and they already are", async () => {
      const { client, sent } = setup(() => ({ body: { number: 12, node_id: "PR_kwDOabc", draft: false } }));

      await client.markPullReady(12);

      expect(sent.map(({ method, path }) => [method, path])).toEqual([["GET", "/repos/olive/recipe-box/pulls/12"]]);
    });

    it("have a conversation, read and written as the comments of the issue with their number", async () => {
      const { client, sent } = setup(({ method }) =>
        method === "GET"
          ? { body: [{ id: 9001, user: { login: "olive" }, body: "The review passes." }] }
          : { status: 201, body: { id: 9002 } },
      );

      expect(await client.listComments(12)).toEqual([{ id: 9001, author: "olive", body: "The review passes." }]);
      await client.createComment(12, "Thanks.");

      expect(sent.map(({ method, path, body }) => [method, path, body])).toEqual([
        ["GET", "/repos/olive/recipe-box/issues/12/comments", undefined],
        ["POST", "/repos/olive/recipe-box/issues/12/comments", { body: "Thanks." }],
      ]);
    });
  });

  describe("the checks of a commit", () => {
    const COMMIT = "3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c";
    const run = (name: string, extra: object = {}) => ({
      __typename: "CheckRun",
      name,
      status: "COMPLETED",
      conclusion: "SUCCESS",
      detailsUrl: `https://ci.example/${name}`,
      title: null,
      ...extra,
    });
    const status = (context: string, state: string, extra: object = {}) => ({
      __typename: "StatusContext",
      context,
      state,
      targetUrl: null,
      description: null,
      ...extra,
    });
    const page = (nodes: Array<object | null>, next: string | null) => ({
      body: {
        data: {
          repository: {
            object: {
              statusCheckRollup: { contexts: { pageInfo: { hasNextPage: next !== null, endCursor: next }, nodes } },
            },
          },
        },
      },
    });

    it("are the check runs and the commit statuses, page after page, in GitHub's own words", async () => {
      const { client, sent } = setup(({ body }) =>
        (body as { variables: { after: string | null } }).variables.after === "cursor-1"
          ? page(
              [
                status("deploy/preview", "PENDING", { targetUrl: "https://preview.example", description: "Building" }),
                status("coverage", "FAILURE", { description: "Coverage fell to 71%" }),
                status("licence", "SUCCESS"),
                status("required", "EXPECTED"),
                status("scan", "ERROR"),
              ],
              null,
            )
          : page(
              [
                run("test", { conclusion: "FAILURE", title: "3 tests failed" }),
                run("lint"),
                run("e2e", { status: "IN_PROGRESS", conclusion: null }),
                run("queued", { status: "QUEUED", conclusion: null, detailsUrl: null }),
                run("build", { conclusion: "TIMED_OUT" }),
                null,
              ],
              "cursor-1",
            ),
      );

      expect(await client.listChecks(COMMIT)).toEqual([
        {
          name: "test",
          completed: true,
          conclusion: "failure",
          url: "https://ci.example/test",
          summary: "3 tests failed",
        },
        { name: "lint", completed: true, conclusion: "success", url: "https://ci.example/lint", summary: null },
        { name: "e2e", completed: false, conclusion: null, url: "https://ci.example/e2e", summary: null },
        { name: "queued", completed: false, conclusion: null, url: null, summary: null },
        { name: "build", completed: true, conclusion: "timed_out", url: "https://ci.example/build", summary: null },
        {
          name: "deploy/preview",
          completed: false,
          conclusion: null,
          url: "https://preview.example",
          summary: "Building",
        },
        { name: "coverage", completed: true, conclusion: "failure", url: null, summary: "Coverage fell to 71%" },
        { name: "licence", completed: true, conclusion: "success", url: null, summary: null },
        { name: "required", completed: false, conclusion: null, url: null, summary: null },
        { name: "scan", completed: true, conclusion: "error", url: null, summary: null },
      ]);
      const asked = sent.map(({ body }) => body as { query: string; variables: object });
      expect(asked[0]?.query).toContain("statusCheckRollup");
      expect(asked.map(({ variables }) => variables)).toEqual([
        { owner: "olive", name: "recipe-box", commit: COMMIT, after: null },
        { owner: "olive", name: "recipe-box", commit: COMMIT, after: "cursor-1" },
      ]);
    });

    it("are none for a commit nothing reported on, and for one GitHub doesn't hold", async () => {
      const silent = setup(() => ({ body: { data: { repository: { object: { statusCheckRollup: null } } } } }));
      const unknown = setup(() => ({ body: { data: { repository: { object: null } } } }));

      expect(await silent.client.listChecks(COMMIT)).toEqual([]);
      expect(await unknown.client.listChecks(COMMIT)).toEqual([]);
    });
  });

  describe("a file on the default branch", () => {
    const pull = (extra: object = {}) => ({
      merged: true,
      baseRefName: "main",
      mergedBy: { login: "olive" },
      baseRepository: { nameWithOwner: "olive/recipe-box" },
      ...extra,
    });
    const answer = (pulls: object[] | null, extra: { text?: string | null; author?: object | null } = {}) => ({
      body: {
        data: {
          repository: {
            nameWithOwner: "olive/recipe-box",
            defaultBranchRef: {
              name: "main",
              target: {
                history: {
                  nodes:
                    pulls === null
                      ? []
                      : [
                          {
                            author: extra.author === undefined ? { user: { login: "colin" } } : extra.author,
                            associatedPullRequests: { nodes: pulls },
                          },
                        ],
                },
              },
            },
            object:
              pulls === null ? null : { text: extra.text === undefined ? "The plan" : extra.text, isTruncated: false },
          },
        },
      },
    });
    const file = (given: ReturnType<typeof answer>) => setup(() => given).client.publishedFile("hum/specs/a/plan.md");

    it("comes with who changed it last and who merged that change", async () => {
      const { client, sent } = setup(() => answer([pull()]));

      expect(await client.publishedFile("hum/specs/a/plan.md")).toEqual({
        branch: "main",
        text: "The plan",
        author: "colin",
        mergedBy: "olive",
      });
      expect(sent.map(({ method, path }) => [method, path])).toEqual([["POST", "/graphql"]]);
      expect(sent[0]?.body).toMatchObject({
        variables: {
          owner: "olive",
          name: "recipe-box",
          path: "hum/specs/a/plan.md",
          expression: "HEAD:hum/specs/a/plan.md",
        },
      });
    });

    it("was pushed directly when no pull request merged it into that branch of that repository", async () => {
      const elsewhere = [
        pull({ merged: false }),
        pull({ baseRefName: "release" }),
        pull({ baseRepository: { nameWithOwner: "mallory/recipe-box" } }),
      ];
      expect((await file(answer(elsewhere)))?.mergedBy).toBeUndefined();
      expect((await file(answer([])))?.mergedBy).toBeUndefined();
      expect((await file(answer([...elsewhere, pull({ mergedBy: { login: "sam-cook" } })])))?.mergedBy).toBe(
        "sam-cook",
      );
    });

    it("names nobody when the account that wrote or merged it is gone", async () => {
      expect(await file(answer([pull({ mergedBy: null })], { author: { user: null } }))).toMatchObject({
        author: "",
        mergedBy: "",
      });
      expect((await file(answer([], { author: null })))?.author).toBe("");
    });

    it("is undefined when the branch has no such file, or it isn't text", async () => {
      expect(await file(answer(null))).toBeUndefined();
      expect(await file(answer([pull()], { text: null }))).toBeUndefined();
    });
  });

  it("only lists the issues changed since a given time when told to", async () => {
    const sent: unknown[] = [];
    const client = octokitClient({
      token: "test-token",
      repository: "olive/recipe-box",
      since: "2026-12-01T09:00:00Z",
      fetch: (async (_input: string | URL | Request, init?: RequestInit) => {
        sent.push((JSON.parse(String(init?.body)) as { variables: { since: unknown } }).variables.since);
        const issues = { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] };
        return new Response(JSON.stringify({ data: { repository: { issues } } }), {
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
    });
    expect(await client.listIssues()).toEqual([]);
    expect(sent).toEqual(["2026-12-01T09:00:00Z"]);
  });

  it("reports what the GraphQL API refuses as the REST API would", async () => {
    const refusing = (type: string, headers: Record<string, string> = {}) =>
      setup(() => ({ body: { data: null, errors: [{ type, message: `It was ${type}.` }] }, headers }))
        .client.listIssues()
        .catch((caught: unknown) => caught);

    const missing = await refusing("NOT_FOUND");
    expect(missing).toBeInstanceOf(GitHubError);
    expect(missing).toMatchObject({ status: 404, message: "GitHub answered: It was NOT_FOUND." });

    // A used-up rate limit is told apart from a refusal, so it is waited out.
    expect(await refusing("RATE_LIMITED", { "x-ratelimit-reset": "1796115600" })).toMatchObject({
      status: 403,
      limits: { remaining: 0, reset: 1796115600 },
    });
    expect(await refusing("FORBIDDEN")).toMatchObject({ status: 403, limits: {} });
    expect(await refusing("SOMETHING_ELSE")).toMatchObject({ status: 422 });
  });

  it("reports what GitHub says about its rate limits, and never the token", async () => {
    const { client } = setup(() => ({
      status: 403,
      body: { message: "You have exceeded a secondary rate limit." },
      headers: { "retry-after": "30", "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1796115600" },
    }));

    const error = await client.getIssue(1).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GitHubError);
    expect(error).toMatchObject({
      status: 403,
      limits: { retryAfter: 30, remaining: 0, reset: 1796115600 },
    });
    expect(String((error as Error).message)).toContain("secondary rate limit");
    expect(JSON.stringify(error) + String((error as Error).message)).not.toContain("test-token");
  });

  it("reports a request GitHub never answered as a status 500, which is tried again", async () => {
    const client = octokitClient({
      token: "test-token",
      repository: "olive/recipe-box",
      fetch: (async () => {
        throw new TypeError("fetch failed");
      }) as typeof fetch,
    });
    await expect(client.viewer()).rejects.toMatchObject({ name: "GitHubError", status: 500 });
  });
});
