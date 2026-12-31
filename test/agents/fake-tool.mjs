// Stands in for an agent tool's command. It writes down how it was started, where FAKE_RECORD says,
// then plays what the file FAKE_PLAY names: an output, an exit code, or a run that never ends.

import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const play = process.env.FAKE_PLAY ? JSON.parse(readFileSync(process.env.FAKE_PLAY, "utf8")) : {};

if (args.length === 1 && args[0] === "--version") {
  process.exit(play.versionCode ?? 0);
}

if (play.ignoreTerm) process.on("SIGTERM", () => {});

// A command the agent started, which has to go when the agent is stopped.
const child = play.child
  ? spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" })
  : undefined;

// A command the agent started in a group of its own, as a `hum` that runs a tool does: it goes only
// if this process stops it when told to stop. It ends by itself, so a failed test leaves nothing behind.
const apart = play.apart
  ? spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore", detached: true })
  : undefined;
if (apart) {
  process.on("SIGTERM", () => {
    process.kill(-apart.pid, "SIGKILL");
    process.exit(143);
  });
}

const KEPT = [
  "CLAUDECODE",
  "CLAUDE_CODE_SESSION_ID",
  "CODEX_THREAD_ID",
  "OPENCODE_SESSION_ID",
  "OPENCODE_CONFIG_CONTENT",
];
const env = Object.fromEntries(
  [...KEPT, "FAKE_KEPT"].flatMap((name) => (name in process.env ? [[name, process.env[name]]] : [])),
);

if (process.env.FAKE_RECORD) {
  writeFileSync(
    process.env.FAKE_RECORD,
    JSON.stringify({
      args,
      cwd: process.cwd(),
      env,
      stdin: readFileSync(0, "utf8"),
      child: child?.pid,
      apart: apart?.pid,
    }),
  );
}

process.stdout.write(play.stdout ?? "");
process.stderr.write(play.stderr ?? "");

if (play.hang) setInterval(() => {}, 1000);
else process.exit(play.exitCode ?? 0);
