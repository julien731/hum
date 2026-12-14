// A command that opens its control room itself instead of through openProject. It skips the
// settings check, so the guard in test/project/guard.test.ts must catch it. Never registered.

import type { Command } from "../../../src/cli/io.js";
import { octokitClient } from "../../../src/control-room/github/octokit.js";
import { GitHubRoom } from "../../../src/control-room/github/room.js";
import { findToken } from "../../../src/control-room/github/token.js";
import { readTrusted } from "../../../src/trust/trust.js";

export const peekCommand: Command = {
  name: "peek",
  summary: "Lists the control room's records",
  async run(_args, io) {
    const client = octokitClient({ token: await findToken(), repository: "example-org/recipe-box" });
    const state = await readTrusted(new GitHubRoom({ client }));
    io.out(`${state.records.length} records\n`);
    return 0;
  },
};
