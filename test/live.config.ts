// Runs the contract suite against the real GitHub: `npm run test:github`. It is kept out of
// `npm test`, which never touches the network. See test/control-room/github/live.suite.ts.

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/control-room/github/live.suite.ts"],
    // Each case makes dozens of requests, and GitHub slows down accounts that write a lot at once.
    testTimeout: 15 * 60_000,
  },
});
