// The contract suite against the real GitHub. It runs on request, on your own machine, with
// `npm run test:github`: this repository is public, and CI holds no token that can write. `npm test`
// never runs it.
//
// Put these in a `.env` file at the root of the repository, which git ignores (see .env.example):
//
//   HUM_TEST_GITHUB_REPO            the sandbox repository, as owner/name. It must be public.
//   HUM_TEST_GITHUB_TOKEN           a token of someone with write access, that only reaches the sandbox
//   HUM_TEST_GITHUB_OUTSIDER_TOKEN  optional: a token of an account with no role in the sandbox
//
// Without the first two, the suite is reported as skipped. Without the third, its outsider cases
// are. An outsider can't label on GitHub, so the two label cases only run on the in-memory GitHub.
//
// Only that file counts. The same variables set in the shell are not read: a suite that opens and
// closes dozens of issues must be asked for in this checkout, not inherited from somewhere else.
//
// Every case gets its own namespace, made of the run's ID and the case's number: its records carry
// it in their hidden marker and no other case reads them. Each case closes its issues when it ends.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { describe, it } from "vitest";
import type { Ref } from "../../../src/control-room/contract.js";
import { readSection } from "../../../src/control-room/github/body.js";
import { type GitHubClient, WRITES } from "../../../src/control-room/github/client.js";
import { octokitClient } from "../../../src/control-room/github/octokit.js";
import { withRetry } from "../../../src/control-room/github/retry.js";
import { GitHubRoom } from "../../../src/control-room/github/room.js";
import { parseConfig } from "../../../src/formats/config.js";
import { repoRoot } from "../../helpers.js";
import { controlRoomContract } from "../contract-suite.js";

const envFile = join(repoRoot, ".env");
const asked = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};

const repository = asked.HUM_TEST_GITHUB_REPO;
const token = asked.HUM_TEST_GITHUB_TOKEN;
const outsiderToken = asked.HUM_TEST_GITHUB_OUTSIDER_TOKEN;

if (!repository || !token) {
  describe.skip("the GitHub adapter on a real repository", () => {
    it("runs the contract suite when .env sets HUM_TEST_GITHUB_REPO and HUM_TEST_GITHUB_TOKEN", () => {});
  });
} else {
  // The suite opens, labels and closes dozens of issues. It must never do so in the repository
  // where this project's own work is tracked.
  const config = parseConfig(readFileSync(join(repoRoot, "hum/config.yaml"), "utf8"), "hum/config.yaml").value;
  if (config?.controlRoom?.repository.toLowerCase() === repository.toLowerCase()) {
    throw new Error(`HUM_TEST_GITHUB_REPO is ${repository}, this project's own control room. Use a sandbox.`);
  }

  const runId = `test-${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}-${randomBytes(3).toString("hex")}`;
  // Only what changed since this run began is listed, so earlier runs' issues cost nothing. The
  // five minutes cover a clock that disagrees with GitHub's.
  const since = new Date(Date.now() - 5 * 60_000).toISOString();
  let cases = 0;
  let writes = 0;

  /** GitHub as one account, counting the requests that change something. */
  const connect = (accountToken: string): GitHubClient => {
    const client = withRetry(octokitClient({ token: accountToken, repository, since, warn: console.warn }), {
      maxWaitMs: 10 * 60_000,
    });
    const counted: readonly string[] = WRITES;
    return new Proxy(client, {
      get(target, property, receiver) {
        const value: unknown = Reflect.get(target, property, receiver);
        if (typeof value !== "function" || typeof property !== "string" || !counted.includes(property)) return value;
        return (...args: unknown[]) => {
          writes++;
          return value.apply(target, args);
        };
      },
    });
  };

  const trusted = connect(token);
  const outsider = outsiderToken ? connect(outsiderToken) : undefined;
  const reply = (client: GitHubClient) => (ref: Ref, body: string) => client.createComment(Number(ref), body);

  controlRoomContract(`the GitHub adapter on ${repository} (run ${runId})`, async () => {
    const namespace = `${runId}-${++cases}`;
    return {
      room: new GitHubRoom({ client: trusted, namespace }),
      writes: () => writes,
      trusted: {
        name: await trusted.viewer(),
        reply: reply(trusted),
        label: (ref: Ref, name: string) => trusted.addLabels(Number(ref), [name]),
      },
      outsider: outsider && {
        name: await outsider.viewer(),
        room: new GitHubRoom({ client: outsider, namespace }),
        reply: reply(outsider),
      },
      cleanup: async () => {
        for (const issue of await trusted.listIssues()) {
          if (issue.state !== "open" || readSection(issue.body)?.marker.namespace !== namespace) continue;
          await trusted.updateIssue(issue.number, { state: "closed", stateReason: "not_planned" });
        }
      },
    };
  });
}
