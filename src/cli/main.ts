import { HUM_VERSION } from "../version.js";
import type { Command, Io } from "./io.js";

export const EXIT_USAGE = 2;

export function helpText(commands: readonly Command[]): string {
  const width = Math.max(...commands.map((command) => command.name.length));
  return [
    `Hum ${HUM_VERSION}: build software with AI agents.`,
    "",
    "Usage: hum <command> [options]",
    "",
    "Commands:",
    ...commands.map((command) => `  ${command.name.padEnd(width)}  ${command.summary}`),
    "",
    "Options:",
    "  -h, --help     Show this help",
    "  -v, --version  Show Hum's version",
    "",
  ].join("\n");
}

/** Runs the CLI and resolves to the exit code. Never calls process.exit, so it can be tested. */
export async function main(argv: string[], commands: readonly Command[], io: Io): Promise<number> {
  const [first, ...rest] = argv;
  if (first === undefined || first === "-h" || first === "--help" || first === "help") {
    io.out(helpText(commands));
    return 0;
  }
  if (first === "-v" || first === "--version") {
    io.out(`${HUM_VERSION}\n`);
    return 0;
  }
  const command = commands.find((candidate) => candidate.name === first);
  if (!command) {
    const kind = first.startsWith("-") ? "option" : "command";
    io.err(`Unknown ${kind} "${first}". Run \`hum --help\` to see the commands.\n`);
    return EXIT_USAGE;
  }
  return command.run(rest, io);
}
