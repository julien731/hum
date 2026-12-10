/** Where a command writes. Tests pass a buffer; the real CLI passes the process streams. */
export interface Io {
  out(text: string): void;
  err(text: string): void;
}

export interface Command {
  name: string;
  summary: string;
  /** Resolves to the process exit code. */
  run(args: string[], io: Io): Promise<number>;
}
