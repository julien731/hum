const GITHUB_HOSTS = new Set(["github.com", "www.github.com", "ssh.github.com"]);
const NAME = /^[\w.-]+$/;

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

/** `owner/name` for a remote on github.com, in any form git writes one. Undefined for anything else. */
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
