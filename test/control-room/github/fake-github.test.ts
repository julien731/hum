import { describe, expect, it } from "vitest";
import type { IssueChanges } from "../../../src/control-room/github/client.js";
import { FakeGitHub, type Role } from "./fake-github.js";

// The adapter's tests are only as good as the rules this GitHub keeps.
describe("updateIssue on the in-memory GitHub", () => {
  async function opened(role: Role = "none") {
    const github = new FakeGitHub({ people: { colin: role } });
    const { number } = await github.as("mallory").createIssue({ title: "Tick items", body: "As written." });
    const update = (login: string, changes: IssueChanges) => github.as(login).updateIssue(number, changes);
    return { github, issue: github.issue(number), update };
  }

  it("lets the person who opened an issue edit, close and reopen it without a role", async () => {
    const { issue, update } = await opened();
    await update("Mallory", { title: "Tick things", body: "Rewritten.", state: "closed" });
    expect(issue).toMatchObject({ title: "Tick things", body: "Rewritten.", state: "closed" });
    await update("mallory", { state: "open" });
    expect(issue.state).toBe("open");
  });

  it.each<[Role, IssueChanges, string | undefined]>([
    ["read", { title: "New" }, "edit someone else's issue"],
    ["triage", { title: "New" }, "edit someone else's issue"],
    ["triage", { body: "New" }, "edit someone else's issue"],
    ["write", { title: "New", body: "New" }, undefined],
    ["read", { state: "closed" }, "close or reopen someone else's issue"],
    ["read", { state: "open" }, "close or reopen someone else's issue"],
    ["triage", { state: "closed" }, undefined],
    ["read", { title: "New", state: "closed" }, "edit someone else's issue"],
    ["triage", { title: "New", state: "closed" }, "edit someone else's issue"],
    ["read", {}, undefined],
  ])("answers someone with the %s role who sends %j", async (role, changes, refused) => {
    const { github, issue, update } = await opened(role);
    const before = structuredClone(issue);
    const writes = github.writes;

    if (refused === undefined) {
      await update("colin", changes);
      expect(issue).toMatchObject(changes);
      expect(github.writes).toBe(writes + 1);
    } else {
      await expect(update("colin", changes)).rejects.toThrow(`GitHub answered 403: colin may not ${refused}`);
      expect(issue).toEqual(before);
      expect(github.writes).toBe(writes);
    }
  });

  it("leaves what isn't sent as it was, and takes an empty text", async () => {
    const { issue, update } = await opened();
    await update("olive", { title: "Tick things" });
    expect(issue).toMatchObject({ title: "Tick things", body: "As written.", state: "open", stateReason: null });
    await update("olive", { body: "" });
    expect(issue).toMatchObject({ title: "Tick things", body: "" });
  });

  it("gives a closed issue the reason sent, or completed, and a reopened one its own", async () => {
    const { issue, update } = await opened();
    await update("olive", { state: "closed", stateReason: "not_planned" });
    expect(issue.stateReason).toBe("not_planned");
    await update("olive", { state: "open" });
    expect(issue.stateReason).toBe("reopened");
    await update("olive", { state: "closed" });
    expect(issue.stateReason).toBe("completed");
  });
});

describe("pull requests on the in-memory GitHub", () => {
  const COMMIT = "3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c";
  const NEXT = "9c8b7a6f5e4d3c2b1a0f9e8d7c6b5a4f3e2d1c0b";

  it("are on the commit their branch was pushed to, while they are open", async () => {
    const github = new FakeGitHub();
    github.push("hum/SL-1", COMMIT);
    const number = github.openPullRequest({ head: "hum/SL-1", draft: true });
    const fork = github.openPullRequest({ author: "mallory", head: "mallory:hum/SL-1" });
    const commits = async () => (await github.as("olive").listPulls()).map((pull) => pull.headCommit);

    expect(await commits()).toEqual([COMMIT, expect.stringMatching(/^[0-9a-f]{40}$/)]);
    expect(github.pull(fork).headCommit).not.toBe(COMMIT);

    github.push("hum/SL-1", NEXT);
    expect(github.pull(number).headCommit).toBe(NEXT);

    github.mergePullRequest(number, "olive");
    github.push("hum/SL-1", COMMIT);
    expect(github.pull(number).headCommit).toBe(NEXT);
    expect(github.pull(fork).headCommit).not.toBe(COMMIT);
  });

  it.each<[string, Role, string | undefined]>([
    ["sam-cook", "none", undefined],
    ["colin", "write", undefined],
    ["colin", "triage", "mark someone else's pull request ready for review"],
    ["mallory", "none", "mark someone else's pull request ready for review"],
  ])("answers %s, with the %s role, who marks a draft ready", async (login, role, refused) => {
    const github = new FakeGitHub({ people: { colin: role } });
    const number = github.openPullRequest({ author: "sam-cook", draft: true });

    if (refused === undefined) {
      await github.as(login).markPullReady(number);
      expect(github.pull(number)).toMatchObject({ draft: false, readyAt: expect.any(String) });
      expect(github.writes).toBe(1);
    } else {
      await expect(github.as(login).markPullReady(number)).rejects.toThrow(
        `GitHub answered 403: ${login} may not ${refused}`,
      );
      expect(github.pull(number)).toMatchObject({ draft: true, readyAt: null });
      expect(github.writes).toBe(0);
    }
  });

  it("keep when they were marked ready, when asked again", async () => {
    const github = new FakeGitHub();
    const number = github.openPullRequest({ draft: true });
    await github.as("olive").markPullReady(number);
    const { readyAt } = github.pull(number);

    await github.as("olive").markPullReady(number);

    expect(github.pull(number).readyAt).toBe(readyAt);
  });

  it("take a comment from anyone, kept apart from the issues' comments", async () => {
    const github = new FakeGitHub();
    const issue = await github.as("olive").createIssue({ title: "Tick items", body: "" });
    const number = github.openPullRequest({ draft: true });

    await github.as("mallory").createComment(number, "Looks fine to me.");
    await github.as("olive").createComment(number, "The review passes.");

    expect(await github.as("olive").listComments(number)).toMatchObject([
      { author: "mallory", body: "Looks fine to me." },
      { author: "olive", body: "The review passes." },
    ]);
    expect(await github.as("olive").listComments(issue.number)).toEqual([]);
  });
});
