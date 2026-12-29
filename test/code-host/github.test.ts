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
    push: (branch, commit) => github.push(branch, commit),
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

  it("changes nothing when it reads", async () => {
    const github = new FakeGitHub();
    const number = github.openPullRequest({ files: ["README.md"] });
    const host = new GitHubCodeHost(github.as("olive"));

    await host.listPullRequests();
    await host.changedFiles(number);
    await host.listPullRequestComments(number);
    await host.defaultBranch();
    await host.ci("3f2a1b9");

    expect(github.writes).toBe(0);
  });
});
