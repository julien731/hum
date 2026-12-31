// A GitHub repository held in memory. `as(login)` gives the client one account would have, the way a
// token does.
//
// It keeps GitHub's own rules, since the adapter relies on them, for a public repository:
//
// - anyone can open an issue, comment, and edit or close an issue they opened;
// - labels, assignees, sub-issues, blockers and closing someone else's issue take the triage role;
// - editing someone else's issue, and creating a label in the repository, take write access;
// - editing someone else's comment takes write access;
// - only people with write access may ask what someone's permission is;
// - putting a label on an issue that already has it does nothing, and leaves no event;
// - a pull request is opened from a branch someone pushed, one open pull request per branch, and its
//   description is edited, and its draft state lifted, by who opened it or by someone with write access;
// - a pull request's conversation is the comments of the issue with its number, so anyone can add to it.

import {
  type Commit,
  type CommitCheck,
  type GitHubClient,
  GitHubError,
  type Issue,
  type IssueChanges,
  type IssueComment,
  type IssueLink,
  type LabelDefinition,
  type LabelEvent,
  MOST_PULL_COMMITS,
  type PublishedDocument,
  type Pull,
  type PullReview,
} from "../../../src/control-room/github/client.js";

/** GitHub's repository roles, weakest first. `none` is everyone else on a public repository. */
export const ROLES = ["none", "read", "triage", "write", "maintain", "admin"] as const;
export type Role = (typeof ROLES)[number];

export interface FakeGitHubOptions {
  /** `owner/name`. Default `olive/recipe-box`. */
  repository?: string;
  /** Whether the owner is a person, who is then an admin, or an organization. Default `user`. */
  ownerKind?: "user" | "organization";
  /** The people with a role, besides the owner. */
  people?: Record<string, Role>;
}

interface StoredIssue extends Issue {
  pullRequest: boolean;
  parent: number | undefined;
  blockedBy: number[];
  thread: IssueComment[];
  events: LabelEvent[];
}

interface StoredPull extends Pull {
  files: string[];
  commits: Commit[];
  reviews: PullReview[];
}

export interface OpenedPull {
  /** Default `olive`. */
  author?: string;
  body?: string;
  draft?: boolean;
  files?: string[];
  /** Default `main`. */
  base?: string;
  /** Default `patch-<number>`. */
  head?: string;
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function rewrite(issue: StoredIssue, { title, body }: IssueChanges): void {
  issue.title = title ?? issue.title;
  issue.body = body ?? issue.body;
}

function move(issue: StoredIssue, state: Issue["state"], reason: IssueChanges["stateReason"]): void {
  issue.state = state;
  issue.stateReason = state === "open" ? "reopened" : (reason ?? "completed");
}

export class FakeGitHub {
  /** How many requests that change something were made, by anyone. */
  writes = 0;
  /** Every request made, in order, as `login method`. */
  readonly calls: string[] = [];
  /** The changes GitHub refuses for now, by method, as when part of it is down. */
  readonly down = new Set<string>();
  /** What happens once while GitHub handles a change, by method, as when two commands write at the same time. */
  readonly during = new Map<string, () => Promise<unknown>>();
  readonly repository: string;
  readonly labels: LabelDefinition[] = [];
  private readonly ownerKind: "user" | "organization";
  private readonly people = new Map<string, Role>();
  private readonly issues: StoredIssue[] = [];
  private readonly files = new Map<string, PublishedDocument>();
  private readonly pulls: StoredPull[] = [];
  private readonly branches = new Map<string, string>();
  private readonly checks = new Map<string, CommitCheck[]>();
  /** The commits of `main`, oldest first. */
  private readonly history: Commit[] = [];
  private minutes = 0;
  private commentIds = 9000;

  constructor(options: FakeGitHubOptions = {}) {
    this.repository = options.repository ?? "olive/recipe-box";
    this.ownerKind = options.ownerKind ?? "user";
    if (this.ownerKind === "user") this.grant(this.repository.split("/")[0] ?? "", "admin");
    for (const [login, role] of Object.entries(options.people ?? {})) this.grant(login, role);
  }

  grant(login: string, role: Role): void {
    this.people.set(login.toLowerCase(), role);
  }

  /** An issue as GitHub holds it, for tests to look at. */
  issue(number: number): StoredIssue {
    const issue = this.issues.find((candidate) => candidate.number === number);
    if (!issue) throw new GitHubError(404, "GitHub answered 404: Not Found");
    return issue;
  }

  /**
   * Puts a file on the default branch, `main`. With `mergedBy` it arrives through a pull request
   * that person merged; without, `author` pushed it straight to the branch.
   */
  publish(path: string, text: string, how: { author: string; mergedBy?: string }): void {
    this.files.set(path, { branch: "main", text, author: how.author, mergedBy: how.mergedBy });
  }

  /** Adds a pull request, which GitHub numbers with the issues. */
  openPullRequest(opened: OpenedPull = {}): number {
    const { author = "olive", body = "", draft = false, files = [], base = "main" } = opened;
    const { number } = this.add(author, "A pull request", body, true);
    const head = opened.head ?? `patch-${number}`;
    // A branch nobody pushed here, such as a fork's, still has a commit of its own.
    const headCommit = this.branches.get(head) ?? String(number).padStart(40, "0");
    const createdAt = this.tick();
    this.pulls.push({
      number,
      body,
      author,
      state: "open",
      draft,
      base,
      head,
      headCommit,
      createdAt,
      readyAt: null,
      mergedAt: null,
      mergedBy: null,
      mergeCommit: null,
      files: [...files],
      commits: [{ sha: headCommit, message: "Work", committedAt: createdAt, parents: 1 }],
      reviews: [],
    });
    return number;
  }

  /** A pull request as GitHub holds it, for tests to look at and to change by hand. */
  pull(number: number): StoredPull {
    const pull = this.pulls.find((candidate) => candidate.number === number);
    if (!pull) throw new GitHubError(404, "GitHub answered 404: Not Found");
    return pull;
  }

  markReady(number: number): void {
    const pull = this.pull(number);
    pull.draft = false;
    pull.readyAt = this.tick();
  }

  mergePullRequest(number: number, by: string): void {
    const pull = this.pull(number);
    pull.state = "merged";
    pull.mergedAt = this.tick();
    pull.mergedBy = by;
    pull.mergeCommit = String(number).padEnd(40, "e");
    if (pull.base === "main") {
      const message = `Merge pull request #${number}`;
      this.history.push({ sha: pull.mergeCommit, message, committedAt: pull.mergedAt, parents: 2 });
    }
  }

  /** A review someone submits, in GitHub's own words: `CHANGES_REQUESTED`, `APPROVED`, `COMMENTED`… */
  reviewPullRequest(login: string, number: number, state: string): void {
    this.pull(number).reviews.push({ author: login, state, submittedAt: state === "PENDING" ? null : this.tick() });
  }

  /** A commit that reaches `main`, however it got there. Answers its ID. */
  commitToMain(message: string): string {
    const sha = String(this.history.length + 1).padStart(40, "c");
    this.history.push({ sha, message, committedAt: this.tick(), parents: 1 });
    return sha;
  }

  closePullRequest(number: number): void {
    this.pull(number).state = "closed";
  }

  /**
   * A branch as git pushed it, which is no request to the API. With `merge`, the commit is one that
   * brings another branch into this one.
   */
  push(branch: string, commit: string, how: { merge?: boolean } = {}): void {
    this.branches.set(branch, commit);
    for (const pull of this.pulls) {
      if (pull.state !== "open" || pull.head !== branch || pull.headCommit === commit) continue;
      pull.headCommit = commit;
      pull.commits.push({ sha: commit, message: "Work", committedAt: this.tick(), parents: how.merge ? 2 : 1 });
    }
  }

  /** The commit a pushed branch is on. */
  branch(name: string): string | undefined {
    return this.branches.get(name);
  }

  /** What CI says of a commit from now on. A check is completed and successful unless it says otherwise. */
  report(commit: string, checks: Array<Partial<CommitCheck> & { name: string }>): void {
    this.checks.set(
      commit,
      checks.map((check) => {
        const completed = check.completed ?? true;
        const conclusion = completed ? (check.conclusion ?? "success") : null;
        return { name: check.name, completed, conclusion, url: check.url ?? null, summary: check.summary ?? null };
      }),
    );
  }

  /** A pull request as the API lists it. */
  private listed({ files: _, commits: __, reviews: ___, ...pull }: StoredPull): Pull {
    return { ...pull };
  }

  /** Each thing that happens to a pull request happens a minute after the one before. */
  private tick(): string {
    return new Date(Date.UTC(2026, 0, 5, 9, this.minutes++)).toISOString();
  }

  private add(author: string, title: string, body: string, pullRequest = false): StoredIssue {
    const number = this.issues.length + 1;
    const issue: StoredIssue = {
      // Not the number, so that code that confuses the two fails.
      id: 5000 + number,
      number,
      title,
      body,
      author,
      state: "open",
      stateReason: null,
      labels: [],
      assignees: [],
      comments: 0,
      parent: undefined,
      blockedBy: [],
      thread: [],
      events: [],
      pullRequest,
    };
    this.issues.push(issue);
    return issue;
  }

  private byId(id: number): StoredIssue {
    const issue = this.issues.find((candidate) => candidate.id === id);
    if (!issue) throw new GitHubError(404, "GitHub answered 404: Not Found");
    return issue;
  }

  private link(issue: StoredIssue): IssueLink {
    return { id: issue.id, number: issue.number, repository: this.repository };
  }

  private public(issue: StoredIssue): Issue {
    const { id, number, title, body, author, state, stateReason, labels, assignees, comments } = issue;
    return {
      id,
      number,
      title,
      body,
      author,
      state,
      stateReason,
      labels: [...labels],
      assignees: [...assignees],
      comments,
    };
  }

  /** GitHub as one account sees and changes it. */
  as(login: string): GitHubClient {
    const role = () => this.people.get(login.toLowerCase()) ?? "none";
    const atLeast = (needed: Role) => ROLES.indexOf(role()) >= ROLES.indexOf(needed);
    const need = (needed: Role, what: string) => {
      if (!atLeast(needed)) throw new GitHubError(403, `GitHub answered 403: ${login} may not ${what}`);
    };
    const read = <A extends unknown[], R>(name: string, run: (...args: A) => R) => {
      return async (...args: A): Promise<R> => {
        this.calls.push(`${login} ${name}`);
        return run(...args);
      };
    };
    const write = <A extends unknown[], R>(name: string, run: (...args: A) => R) => {
      return async (...args: A): Promise<R> => {
        this.calls.push(`${login} ${name}`);
        const meanwhile = this.during.get(name);
        this.during.delete(name);
        await meanwhile?.();
        if (this.down.has(name)) throw new GitHubError(502, "GitHub answered 502: Bad Gateway");
        const result = run(...args);
        this.writes++;
        return result;
      };
    };

    return {
      repository: this.repository,

      viewer: read("viewer", () => login),
      ownerKind: read("ownerKind", () => this.ownerKind),

      permission: read("permission", (other) => {
        if (!atLeast("write")) {
          throw new GitHubError(403, "GitHub answered 403: Must have push access to view collaborator permission.");
        }
        const theirs = this.people.get(other.toLowerCase()) ?? "none";
        if (theirs === "admin") return "admin";
        if (theirs === "maintain" || theirs === "write") return "write";
        // The repository is public: everyone can read it.
        return "read";
      }),

      publishedFile: read("publishedFile", (path) => {
        const file = this.files.get(path);
        return file && { ...file };
      }),

      defaultBranch: read("defaultBranch", () => "main"),
      listPulls: read("listPulls", () => this.pulls.map((pull) => this.listed(pull))),
      listPullFiles: read("listPullFiles", (number) => [...this.pull(number).files]),
      listPullCommits: read("listPullCommits", (number) =>
        this.pull(number)
          .commits.slice(0, MOST_PULL_COMMITS)
          .map((commit) => ({ ...commit })),
      ),
      listPullReviews: read("listPullReviews", (number) => this.pull(number).reviews.map((review) => ({ ...review }))),
      listCommits: read("listCommits", (since) =>
        this.history
          .filter((commit) => Date.parse(commit.committedAt) >= Date.parse(since))
          .map((commit) => ({ ...commit })),
      ),

      createPull: write("createPull", ({ head, base, body, draft }) => {
        if (!this.branches.has(head)) {
          throw new GitHubError(422, "GitHub answered 422: Validation Failed: head is invalid");
        }
        if (this.pulls.some((pull) => pull.state === "open" && pull.head === head)) {
          throw new GitHubError(422, `GitHub answered 422: A pull request already exists for ${head}.`);
        }
        const number = this.openPullRequest({ author: login, body, draft, base, head });
        return this.listed(this.pull(number));
      }),

      updatePull: write("updatePull", (number, changes) => {
        const pull = this.pull(number);
        if (!sameName(pull.author, login)) need("write", "edit someone else's pull request");
        pull.body = changes.body;
        this.issue(number).body = changes.body;
      }),

      markPullReady: write("markPullReady", (number) => {
        const pull = this.pull(number);
        if (!sameName(pull.author, login)) need("write", "mark someone else's pull request ready for review");
        if (pull.draft) this.markReady(number);
      }),

      listChecks: read("listChecks", (commit) => (this.checks.get(commit) ?? []).map((check) => ({ ...check }))),

      listIssues: read("listIssues", () =>
        this.issues.filter((issue) => !issue.pullRequest).map((issue) => this.public(issue)),
      ),
      getIssue: read("getIssue", (number) => this.public(this.issue(number))),

      createIssue: write("createIssue", ({ title, body }) => this.public(this.add(login, title, body))),

      updateIssue: write("updateIssue", (number, changes) => {
        const issue = this.issue(number);
        const own = sameName(issue.author, login);
        if (changes.title !== undefined || changes.body !== undefined) {
          if (!own) need("write", "edit someone else's issue");
          rewrite(issue, changes);
        }
        if (changes.state !== undefined) {
          if (!own) need("triage", "close or reopen someone else's issue");
          move(issue, changes.state, changes.stateReason);
        }
      }),

      listComments: read("listComments", (number) => this.issue(number).thread.map((comment) => ({ ...comment }))),

      createComment: write("createComment", (number, body) => {
        const issue = this.issue(number);
        issue.thread.push({ id: ++this.commentIds, author: login, body });
        issue.comments++;
      }),

      updateComment: write("updateComment", (id, body) => {
        const comment = this.issues.flatMap((issue) => issue.thread).find((candidate) => candidate.id === id);
        if (!comment) throw new GitHubError(404, "GitHub answered 404: Not Found");
        if (!sameName(comment.author, login)) need("write", "edit someone else's comment");
        comment.body = body;
      }),

      hasLabel: read("hasLabel", (name) => this.labels.some((label) => sameName(label.name, name))),

      createLabel: write("createLabel", (label) => {
        need("write", "create a label");
        if (this.labels.some((existing) => sameName(existing.name, label.name))) {
          throw new GitHubError(422, "GitHub answered 422: Validation Failed: already_exists");
        }
        this.labels.push({ ...label });
      }),

      listLabelEvents: read("listLabelEvents", (number) => this.issue(number).events.map((event) => ({ ...event }))),

      addLabels: write("addLabels", (number, names) => {
        need("triage", "label an issue");
        const issue = this.issue(number);
        for (const name of names) {
          if (issue.labels.some((label) => sameName(label, name))) continue;
          if (!this.labels.some((label) => sameName(label.name, name))) {
            this.labels.push({ name, color: "ededed", description: "" });
          }
          issue.labels.push(name);
          issue.events.push({ label: name, actor: login, added: true });
        }
      }),

      removeLabel: write("removeLabel", (number, name) => {
        need("triage", "label an issue");
        const issue = this.issue(number);
        const at = issue.labels.findIndex((label) => sameName(label, name));
        if (at === -1) throw new GitHubError(404, "GitHub answered 404: Label does not exist");
        issue.labels.splice(at, 1);
        issue.events.push({ label: name, actor: login, added: false });
      }),

      addAssignees: write("addAssignees", (number, logins) => {
        need("triage", "assign an issue");
        const issue = this.issue(number);
        for (const assignee of logins) {
          if (!issue.assignees.some((existing) => sameName(existing, assignee))) issue.assignees.push(assignee);
        }
      }),

      listSubIssues: read("listSubIssues", (parent) => {
        this.issue(parent);
        return this.issues.filter((issue) => issue.parent === parent).map((issue) => this.link(issue));
      }),

      parentOf: read("parentOf", (number) => {
        const { parent } = this.issue(number);
        return parent === undefined ? undefined : this.link(this.issue(parent));
      }),

      addSubIssue: write("addSubIssue", (parent, childId) => {
        need("triage", "change sub-issues");
        const child = this.byId(childId);
        this.issue(parent);
        if (child.parent === parent || child.number === parent) {
          throw new GitHubError(422, "GitHub answered 422: Validation Failed");
        }
        child.parent = parent;
      }),

      removeSubIssue: write("removeSubIssue", (parent, childId) => {
        need("triage", "change sub-issues");
        const child = this.byId(childId);
        if (child.parent !== parent) throw new GitHubError(404, "GitHub answered 404: Not Found");
        child.parent = undefined;
      }),

      listBlockedBy: read("listBlockedBy", (number) =>
        this.issue(number).blockedBy.map((blocker) => this.link(this.issue(blocker))),
      ),

      addBlockedBy: write("addBlockedBy", (number, blockerId) => {
        need("triage", "change what blocks an issue");
        const issue = this.issue(number);
        const blocker = this.byId(blockerId);
        if (blocker.number === number || issue.blockedBy.includes(blocker.number)) {
          throw new GitHubError(422, "GitHub answered 422: Validation Failed");
        }
        issue.blockedBy.push(blocker.number);
      }),

      removeBlockedBy: write("removeBlockedBy", (number, blockerId) => {
        need("triage", "change what blocks an issue");
        const issue = this.issue(number);
        const blocker = this.byId(blockerId);
        if (!issue.blockedBy.includes(blocker.number)) throw new GitHubError(404, "GitHub answered 404: Not Found");
        issue.blockedBy = issue.blockedBy.filter((other) => other !== blocker.number);
      }),
    };
  }
}
