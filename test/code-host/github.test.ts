import { describe, expect, it } from "vitest";
import { GitHubCodeHost } from "../../src/code-host/github.js";
import { FakeGitHub } from "../control-room/github/fake-github.js";
import { codeHostContract } from "./suite.js";

codeHostContract("GitHub as the code host", () => {
  const github = new FakeGitHub();
  return {
    host: new GitHubCodeHost(github.as("olive")),
    open: ({ description, branch, ...opened }) =>
      github.openPullRequest({ ...opened, body: description ?? "", ...(branch === undefined ? {} : { head: branch }) }),
    comment: (author, number, body) => github.as(author).createComment(number, body),
    merge: (number, by) => github.mergePullRequest(number, by),
    close: (number) => github.closePullRequest(number),
    push: (branch, commit, how) => github.push(branch, commit, how),
    requestChanges: (author, number) => github.reviewPullRequest(author, number, "CHANGES_REQUESTED"),
    revert: (number, naming) =>
      github.commitToMain(
        naming === "commit"
          ? `Revert "A pull request"\n\nThis reverts commit ${github.pull(number).mergeCommit}.`
          : `Revert "A pull request" (#99)\n\nReverts ${github.repository}#${number}`,
      ),
    report: (commit, checks) =>
      github.report(
        commit,
        checks.map(({ name, state, url, summary }) => ({
          name,
          completed: state !== "running",
          conclusion: state === "running" ? null : state === "passing" ? "success" : "failure",
          url: url ?? null,
          summary: summary ?? null,
        })),
      ),
  };
});

describe("GitHub as the code host", () => {
  it("leaves out a pull request into another branch than the default one", async () => {
    const github = new FakeGitHub();
    const stacked = github.openPullRequest({ base: "feat/lists" });
    github.mergePullRequest(stacked, "olive");
    const direct = github.openPullRequest();

    const pulls = await new GitHubCodeHost(github.as("olive")).listPullRequests();

    expect(pulls.map((pull) => pull.number)).toEqual([direct]);
  });

  it("names a pull request from someone's fork by the fork's owner and its branch", async () => {
    const github = new FakeGitHub();
    github.openPullRequest({ author: "mallory", head: "mallory:hum/SL-1" });

    const [pull] = await new GitHubCodeHost(github.as("olive")).listPullRequests();

    expect(pull?.branch).toBe("mallory:hum/SL-1");
  });

  it("refuses to open a pull request from a branch nobody pushed", async () => {
    const host = new GitHubCodeHost(new FakeGitHub().as("olive"));

    await expect(
      host.openPullRequest({ branch: "hum/SL-1", title: "SL-1", description: "", draft: true }),
    ).rejects.toThrow("head is invalid");
  });

  it.each([
    ["success", "passing"],
    ["neutral", "passing"],
    ["skipped", "passing"],
    ["failure", "failing"],
    ["error", "failing"],
    ["cancelled", "failing"],
    ["timed_out", "failing"],
    ["action_required", "failing"],
    ["stale", "failing"],
  ])("counts a check that ended with %s as %s", async (conclusion, state) => {
    const github = new FakeGitHub();
    github.report("3f2a1b9", [{ name: "test", conclusion }]);

    expect(await new GitHubCodeHost(github.as("olive")).ci("3f2a1b9")).toEqual({
      state,
      checks: [{ name: "test", state }],
    });
  });

  it("lets only who opened a pull request, or someone with write access, mark it ready", async () => {
    const github = new FakeGitHub({ people: { colin: "write", tess: "triage" } });
    const number = github.openPullRequest({ author: "sam-cook", draft: true });
    const ready = async (login: string) => new GitHubCodeHost(github.as(login)).markReady(number);

    await expect(ready("tess")).rejects.toThrow("tess may not mark someone else's pull request ready for review");
    expect(github.pull(number).draft).toBe(true);

    await ready("colin");
    expect(github.pull(number)).toMatchObject({ draft: false, state: "open" });
  });

  it("counts a review as asking for changes only while it does: not one that approves, comments, waits or was dismissed", async () => {
    const github = new FakeGitHub({ people: { colin: "write" } });
    const number = github.openPullRequest();
    for (const state of ["APPROVED", "COMMENTED", "CHANGES_REQUESTED", "DISMISSED", "PENDING"]) {
      github.reviewPullRequest("colin", number, state);
    }

    const requests = await new GitHubCodeHost(github.as("olive")).listChangeRequests(number);

    expect(requests).toEqual([{ author: "colin", at: expect.stringMatching(/^2026-/) }]);
  });

  it("doesn't give the commits of a pull request that holds as many as GitHub lists: there may be more", async () => {
    const github = new FakeGitHub();
    const host = new GitHubCodeHost(github.as("olive"));
    const number = github.openPullRequest({ head: "hum/SL-1" });
    let pushed = 0;
    const push = (count: number) => {
      for (const last = pushed + count; pushed < last; pushed++) github.push("hum/SL-1", `commit-${pushed}`);
    };

    push(248);
    expect(await host.commits(number)).toHaveLength(249);

    push(1);
    expect(await host.commits(number)).toBeUndefined();

    push(5);
    expect(await host.commits(number)).toBeUndefined();
  });

  it("reads a revert from what git and GitHub write in a commit's message, and nothing from any other", async () => {
    const github = new FakeGitHub();
    const host = new GitHubCodeHost(github.as("olive"));
    github.commitToMain("feat: reverts to the old list when the new one is empty (#31)");
    github.commitToMain('Revert "feat: the list"\n\nThis reverts commit 3f2a1b9c4d.');
    github.commitToMain("Revert two\n\nThis reverts commit 1111111.\nThis reverts commit 2222222.");
    github.commitToMain("Revert the list (#40)\n\nReverts #12\nReverts Olive/Recipe-Box#14");
    github.commitToMain("Take their fix back\n\nReverts someone-else/recipe-box#7");

    const reverts = await host.reverts("2026-01-01T00:00:00Z");

    expect(reverts.map(({ commits, pullRequests }) => ({ commits, pullRequests }))).toEqual([
      { commits: ["3f2a1b9c4d"], pullRequests: [] },
      { commits: ["1111111", "2222222"], pullRequests: [] },
      { commits: [], pullRequests: [12, 14] },
    ]);
  });

  it("changes nothing when it reads", async () => {
    const github = new FakeGitHub();
    const number = github.openPullRequest({ files: ["README.md"] });
    const host = new GitHubCodeHost(github.as("olive"));

    await host.listPullRequests();
    await host.changedFiles(number);
    await host.listPullRequestComments(number);
    await host.defaultBranch();
    await host.ci("3f2a1b9");
    await host.commits(number);
    await host.listChangeRequests(number);
    await host.reverts("2026-01-01T00:00:00Z");

    expect(github.writes).toBe(0);
  });
});
