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
