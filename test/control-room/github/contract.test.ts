// The contract suite runs twice: GitHub has two kinds of people Hum doesn't trust, and they can do
// different things.

import type { Ref } from "../../../src/control-room/contract.js";
import { GitHubRoom } from "../../../src/control-room/github/room.js";
import { type ContractHarness, controlRoomContract } from "../contract-suite.js";
import { FakeGitHub } from "./fake-github.js";

function harness(outsider: "mallory" | "tess"): ContractHarness {
  // olive owns the repository, colin can write, tess can triage, and mallory has no role at all.
  const github = new FakeGitHub({ people: { colin: "write", tess: "triage" } });
  const reply = (login: string) => (ref: Ref, body: string) => github.as(login).createComment(Number(ref), body);
  return {
    room: new GitHubRoom({ client: github.as("olive") }),
    writes: () => github.writes,
    trusted: {
      name: "colin",
      reply: reply("colin"),
      label: (ref: Ref, name: string) => github.as("colin").addLabels(Number(ref), [name]),
    },
    outsider: {
      name: outsider,
      room: new GitHubRoom({ client: github.as(outsider) }),
      reply: reply(outsider),
      // Labelling takes the triage role, so only tess can do it by hand.
      ...(outsider === "tess"
        ? { label: (ref: Ref, name: string) => github.as("tess").addLabels(Number(ref), [name]) }
        : {}),
    },
  };
}

// Anyone on GitHub: they can open issues and comment, and nothing else.
controlRoomContract("the GitHub adapter, with an outsider who has no role", () => harness("mallory"));

// Someone with the triage role: they can label, assign and close, yet can't write, so Hum doesn't
// trust them either.
controlRoomContract("the GitHub adapter, with an outsider who can triage", () => harness("tess"));
