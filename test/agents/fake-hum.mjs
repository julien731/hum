// Stands in for a `hum` an agent runs, which runs a tool of its own in a further group: told to stop,
// it tells that tool to stop, and kills it only after a grace. The tool here never stops when told
// to. It writes its process ID where the first argument says once it is deaf to that, and ends by
// itself after a minute, so a failed test leaves nothing behind.

import { spawn } from "node:child_process";

const [file, graceMs] = process.argv.slice(2);
const TOOL =
  'process.on("SIGTERM", () => {}); require("node:fs").writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => {}, 60000);';

const tool = spawn(process.execPath, ["-e", TOOL, file], { stdio: "ignore", detached: true });
process.on("SIGTERM", () => {
  process.kill(-tool.pid, "SIGTERM");
  setTimeout(() => {
    process.kill(-tool.pid, "SIGKILL");
    process.exit(143);
  }, Number(graceMs));
});
setTimeout(() => {}, 60000);
