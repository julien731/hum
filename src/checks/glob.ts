// The path patterns of hum/config.yaml. A path is written from the project's root, with `/` between
// folders: `*` stays inside one folder, `**` crosses them, `?` is one character, and a pattern that
// ends in `/` takes everything inside that folder.

function translate(pattern: string): string {
  let rest = pattern
    .trim()
    .replace(/^(\.\/)+/, "")
    .replace(/^\/+/, "");
  if (rest.endsWith("/")) rest += "**";
  let source = "";
  while (rest !== "") {
    if (rest.startsWith("**/")) {
      source += "(?:.*/)?";
      rest = rest.slice(3);
    } else if (rest.startsWith("**")) {
      source += ".*";
      rest = rest.slice(2);
    } else if (rest.startsWith("*")) {
      source += "[^/]*";
      rest = rest.slice(1);
    } else if (rest.startsWith("?")) {
      source += "[^/]";
      rest = rest.slice(1);
    } else {
      source += rest.slice(0, 1).replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
      rest = rest.slice(1);
    }
  }
  return source;
}

export type PathMatcher = (path: string) => boolean;

export function pathMatcher(patterns: readonly string[], options: { ignoreCase?: boolean } = {}): PathMatcher {
  const expressions = patterns.map((pattern) => new RegExp(`^${translate(pattern)}$`, options.ignoreCase ? "i" : ""));
  return (path) => expressions.some((expression) => expression.test(path));
}
