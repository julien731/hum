// Which GitHub repository a checkout comes from (plan M2, TD-1). The settings check compares
// hum/config.yaml with the copy on that repository's default branch. It is taken from git, never
// from the file: an edited file could otherwise name a repository whose copy it matches.

const GITHUB_HOSTS = new Set(["github.com", "www.github.com", "ssh.github.com"]);
const NAME = /^[\w.-]+$/;

/** `owner/name` from the path of a remote's URL, or undefined when it isn't one. */
function repositoryOf(path: string): string | undefined {
  const parts = path
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/, "")
    .split("/");
  if (parts.length !== 2) return undefined;
  const [owner = "", name = ""] = parts;
  if (!NAME.test(owner) || !NAME.test(name) || name === "." || name === "..") return undefined;
  return `${owner}/${name}`;
}

/**
 * The repository a remote URL names on github.com, as `owner/name`. Undefined for any other host,
 * a local path or something that isn't a URL. Takes `https://github.com/owner/name.git`, the
 * same with credentials in it, `git@github.com:owner/name.git` and `ssh://git@github.com/owner/name`.
 */
export function githubRepository(remote: string): string | undefined {
  const url = remote.trim();
  // The short SSH form, `[user@]host:path`, which isn't a URL.
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(url);
  if (scp) {
    const [, host = "", path = ""] = scp;
    return GITHUB_HOSTS.has(host.toLowerCase()) ? repositoryOf(path) : undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (!["https:", "http:", "ssh:", "git:", "git+ssh:", "ssh+git:"].includes(parsed.protocol)) return undefined;
  if (!GITHUB_HOSTS.has(parsed.hostname.toLowerCase())) return undefined;
  return repositoryOf(decodeURIComponent(parsed.pathname));
}
