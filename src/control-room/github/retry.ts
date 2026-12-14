// Waiting and asking again (plan M1-4, AC-5): GitHub's rate limits are respected, and a request
// that failed for a passing reason is tried a few more times.
//
// - Rate limited (429, or 403 with what GitHub sends when a limit is hit): wait as long as GitHub
//   says, then ask again.
// - A server error or no answer at all (5xx): wait 1, 2, then 4 seconds.
// - Anything else is an answer, and is not asked again.
//
// Asking twice can do something twice: when the answer to a request that worked is lost, the retry
// creates a second issue or comment. Sync closes a second record of the same item by itself, and a
// repeated comment is harmless next to a sync that stops halfway.

import { type GitHubClient, GitHubError } from "./client.js";

export interface RetryOptions {
  /** How many times a request is made at most, the first included. Default 4. */
  attempts?: number;
  /** The longest single wait, in milliseconds. A longer one fails instead, saying when to come back. Default one minute. */
  maxWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** The time, in milliseconds since 1970. */
  now?: () => number;
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isRateLimit(error: GitHubError): boolean {
  if (error.status === 429) return true;
  return error.status === 403 && (error.limits.retryAfter !== undefined || error.limits.remaining === 0);
}

/** How long to wait before asking again, in milliseconds. Undefined when asking again won't help. */
export function retryDelay(error: unknown, attempt: number, now: number): number | undefined {
  if (!(error instanceof GitHubError)) return undefined;
  if (isRateLimit(error)) {
    const { retryAfter, remaining, reset } = error.limits;
    if (retryAfter !== undefined) return retryAfter * 1000;
    // The window's end, plus a second for clocks that disagree.
    if (remaining === 0 && reset !== undefined) return Math.max(0, reset * 1000 - now) + 1000;
    // GitHub asks for a minute at least when it doesn't say how long.
    return 60_000;
  }
  if (error.status >= 500) return 1000 * 2 ** (attempt - 1);
  return undefined;
}

/** The same client, with every call made again when waiting can help. */
export function withRetry(client: GitHubClient, options: RetryOptions = {}): GitHubClient {
  const { attempts = 4, maxWaitMs = 60_000, sleep = realSleep, now = Date.now } = options;

  const retrying = <A extends unknown[], R>(call: (...args: A) => Promise<R>) => {
    return async (...args: A): Promise<R> => {
      for (let attempt = 1; ; attempt++) {
        try {
          return await call(...args);
        } catch (error) {
          const wait = retryDelay(error, attempt, now());
          if (wait === undefined || attempt >= attempts) throw error;
          if (wait > maxWaitMs) {
            const until = new Date(now() + wait).toISOString();
            throw new Error(`GitHub's rate limit is used up until ${until}. Run this again after that.`, {
              cause: error,
            });
          }
          await sleep(wait);
        }
      }
    };
  };

  return new Proxy(client, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== "function") return value;
      return retrying((...args: unknown[]) => value.apply(target, args));
    },
  });
}
