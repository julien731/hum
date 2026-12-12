// Retrying on rate limits and server errors, with a fake clock (plan M1-4, AC-5).

import { describe, expect, it } from "vitest";
import { type GitHubClient, GitHubError } from "../../../src/control-room/github/client.js";
import { retryDelay, withRetry } from "../../../src/control-room/github/retry.js";

const NOW = Date.parse("2026-12-01T09:00:00Z");

/** A client whose `viewer` fails with each of `failures` in turn, then answers. */
function setup(failures: unknown[], options: { attempts?: number; maxWaitMs?: number } = {}) {
  const waits: number[] = [];
  let calls = 0;
  let now = NOW;
  const flaky = {
    repository: "olive/recipe-box",
    viewer: async () => {
      const failure = failures[calls++];
      if (failure !== undefined) throw failure;
      return "olive";
    },
  } as unknown as GitHubClient;
  const client = withRetry(flaky, {
    ...options,
    now: () => now,
    sleep: async (ms) => {
      waits.push(ms);
      now += ms;
    },
  });
  return { client, waits, calls: () => calls };
}

const serverError = () => new GitHubError(502, "GitHub answered 502: Bad Gateway");

describe("withRetry", () => {
  it("passes an answer through without waiting", async () => {
    const { client, waits, calls } = setup([]);
    expect(await client.viewer()).toBe("olive");
    expect(client.repository).toBe("olive/recipe-box");
    expect(waits).toEqual([]);
    expect(calls()).toBe(1);
  });

  it("asks again after a server error, waiting twice as long each time", async () => {
    const { client, waits, calls } = setup([serverError(), new GitHubError(500, "no answer"), serverError()]);
    expect(await client.viewer()).toBe("olive");
    expect(waits).toEqual([1000, 2000, 4000]);
    expect(calls()).toBe(4);
  });

  it("gives up after a few attempts, with GitHub's own error", async () => {
    const last = new GitHubError(503, "GitHub answered 503: Service Unavailable");
    const { client, waits, calls } = setup([serverError(), serverError(), serverError(), last, serverError()]);
    await expect(client.viewer()).rejects.toBe(last);
    expect(waits).toEqual([1000, 2000, 4000]);
    expect(calls()).toBe(4);
  });

  it("waits as long as GitHub says when a rate limit is hit", async () => {
    const secondary = new GitHubError(403, "You have exceeded a secondary rate limit", { retryAfter: 7 });
    const tooMany = new GitHubError(429, "Too many requests", { retryAfter: 3 });
    const { client, waits } = setup([secondary, tooMany]);
    expect(await client.viewer()).toBe("olive");
    expect(waits).toEqual([7000, 3000]);
  });

  it("waits for the window to end when no request is left in it", async () => {
    const reset = NOW / 1000 + 20;
    const { client, waits } = setup([new GitHubError(403, "API rate limit exceeded", { remaining: 0, reset })]);
    expect(await client.viewer()).toBe("olive");
    // The 20 seconds left, and one more for clocks that disagree.
    expect(waits).toEqual([21_000]);
  });

  it("waits a minute when GitHub limits it without saying how long", async () => {
    const { client, waits } = setup([new GitHubError(429, "Too many requests")]);
    expect(await client.viewer()).toBe("olive");
    expect(waits).toEqual([60_000]);
  });

  it("fails at once, saying when to come back, rather than wait longer than it may", async () => {
    const reset = NOW / 1000 + 45 * 60;
    const limited = new GitHubError(403, "API rate limit exceeded", { remaining: 0, reset });
    const { client, waits, calls } = setup([limited]);
    await expect(client.viewer()).rejects.toThrow(
      "GitHub's rate limit is used up until 2026-12-01T09:45:01.000Z. Run this again after that.",
    );
    expect(waits).toEqual([]);
    expect(calls()).toBe(1);

    const patient = setup([limited], { maxWaitMs: 60 * 60_000 });
    expect(await patient.client.viewer()).toBe("olive");
    expect(patient.waits).toEqual([45 * 60_000 + 1000]);
  });

  it.each<[string, unknown]>([
    ["a refusal that isn't a rate limit", new GitHubError(403, "Must have push access", { remaining: 4999 })],
    ["something that doesn't exist", new GitHubError(404, "Not Found")],
    ["a request GitHub can't accept", new GitHubError(422, "Validation Failed")],
    ["an error that isn't GitHub's", new TypeError("Cannot read properties of undefined")],
  ])("doesn't ask again after %s", async (_, error) => {
    const { client, waits, calls } = setup([error]);
    await expect(client.viewer()).rejects.toBe(error);
    expect(waits).toEqual([]);
    expect(calls()).toBe(1);
  });

  it("makes each request as many times as it's told to", async () => {
    const { client, calls } = setup([serverError(), serverError()], { attempts: 2 });
    await expect(client.viewer()).rejects.toThrow("502");
    expect(calls()).toBe(2);
  });
});

describe("retryDelay", () => {
  it("prefers what GitHub says over the end of the window", () => {
    const error = new GitHubError(403, "limited", { retryAfter: 5, remaining: 0, reset: NOW / 1000 + 600 });
    expect(retryDelay(error, 1, NOW)).toBe(5000);
  });

  it("never waits a negative time when the window has already ended", () => {
    const error = new GitHubError(403, "limited", { remaining: 0, reset: NOW / 1000 - 30 });
    expect(retryDelay(error, 1, NOW)).toBe(1000);
  });
});
