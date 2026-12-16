import { describe, expect, it } from "vitest";
import { GitHubCodeHost } from "../../src/code-host/github.js";
import { FakeGitHub } from "../control-room/github/fake-github.js";
import { codeHostContract } from "./suite.js";

codeHostContract("GitHub as the code host", () => {
  const github = new FakeGitHub();
  return {
    host: new GitHubCodeHost(github.as("olive")),
    open: ({ description, ...opened }) => github.openPullRequest({ ...opened, body: description ?? "" }),
    markReady: (number) => github.markReady(number),
    merge: (number, by) => github.mergePullRequest(number, by),
    close: (number) => github.closePullRequest(number),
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

  it("changes nothing", async () => {
    const github = new FakeGitHub();
    const number = github.openPullRequest({ files: ["README.md"] });
    const host = new GitHubCodeHost(github.as("olive"));

    await host.listPullRequests();
    await host.changedFiles(number);

    expect(github.writes).toBe(0);
  });
});
