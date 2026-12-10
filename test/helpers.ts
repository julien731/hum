import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Io } from "../src/cli/io.js";

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
export const pluginRoot = join(repoRoot, "plugin");

export interface BufferIo extends Io {
  stdout: string;
  stderr: string;
}

export function bufferIo(): BufferIo {
  const io: BufferIo = {
    stdout: "",
    stderr: "",
    out(text) {
      io.stdout += text;
    },
    err(text) {
      io.stderr += text;
    },
  };
  return io;
}
