import { commands } from "./commands.js";
import { main } from "./main.js";

const io = {
  out: (text: string) => process.stdout.write(text),
  err: (text: string) => process.stderr.write(text),
};

main(process.argv.slice(2), commands, io).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    io.err(`hum: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  },
);
