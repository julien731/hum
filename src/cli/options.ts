export interface Options {
  positionals: string[];
  values: Record<string, string>;
}

/**
 * Splits arguments into positionals and `--name value` options. Undefined when an option isn't one of
 * `names`, comes twice or has no value.
 */
export function readOptions(args: readonly string[], names: readonly string[]): Options | undefined {
  const positionals: string[] = [];
  const values: Record<string, string> = {};
  for (let at = 0; at < args.length; at++) {
    const arg = args[at] ?? "";
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const name = arg.slice(2);
    const value = args[++at];
    if (!names.includes(name) || name in values || value === undefined) return undefined;
    values[name] = value;
  }
  return { positionals, values };
}

const ITEM_ID = /^[A-Z][A-Z0-9]*-\d+$/;

export function isItemId(text: string | undefined): text is string {
  return text !== undefined && ITEM_ID.test(text);
}
