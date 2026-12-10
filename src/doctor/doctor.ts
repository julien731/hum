import { compareVersions, formatVersion, parseVersion } from "../semver.js";

export type CheckStatus = "ok" | "info" | "warn" | "fail";

export interface Check {
  status: CheckStatus;
  message: string;
  /** Commands that fix the problem, one per line. */
  fix?: string[];
}

export type LatestRelease = { kind: "found"; version: string } | { kind: "none" } | { kind: "unreachable" };

/** Everything the doctor needs from the outside world, so tests can replace it. */
export interface DoctorEnv {
  nodeVersion: string;
  humVersion: string;
  minNodeMajor: number;
  /** Runs `<command> --version`. Resolves to its output, or undefined if the command isn't installed. */
  toolVersion(command: string): Promise<string | undefined>;
  latestRelease(): Promise<LatestRelease>;
}

interface AgentTool {
  command: string;
  name: string;
  /** Update command for Hum installed through this tool. */
  update: string;
  /** Returns a problem with this version of the tool, if any. */
  problem?: (major: number, minor: number) => string | undefined;
}

export const AGENT_TOOLS: readonly AgentTool[] = [
  {
    command: "claude",
    name: "Claude Code",
    update: "claude plugin update hum@hum   (then restart Claude Code)",
  },
  {
    command: "codex",
    name: "Codex CLI",
    update: "codex plugin marketplace upgrade hum",
    problem: (major, minor) => (major === 0 && minor < 175 ? "Hum is tested with Codex CLI 0.175 or later" : undefined),
  },
  {
    command: "opencode",
    name: "OpenCode",
    update: "opencode plugin update @julien731/hum",
    problem: (major) => (major < 2 ? "Hum's OpenCode plugin needs OpenCode 2.x" : undefined),
  },
];

export async function runDoctor(env: DoctorEnv): Promise<Check[]> {
  const [tools, latest] = await Promise.all([
    Promise.all(AGENT_TOOLS.map(async (tool) => ({ tool, output: await env.toolVersion(tool.command) }))),
    env.humVersion.includes("-dev") ? Promise.resolve(undefined) : env.latestRelease(),
  ]);
  return [
    checkNode(env),
    ...tools.map(({ tool, output }) => checkTool(tool, output)),
    ...checkAnyTool(tools.map(({ output }) => output)),
    checkHum(
      env.humVersion,
      latest,
      tools.filter(({ output }) => output !== undefined).map(({ tool }) => tool),
    ),
  ];
}

function checkNode(env: DoctorEnv): Check {
  const node = parseVersion(env.nodeVersion);
  if (node && node.major >= env.minNodeMajor) {
    return { status: "ok", message: `Node.js ${formatVersion(node)}` };
  }
  return {
    status: "fail",
    message: `Node.js ${env.nodeVersion} is too old: Hum needs ${env.minNodeMajor} or later`,
    fix: [`Install Node.js ${env.minNodeMajor} or later from https://nodejs.org`],
  };
}

function checkTool(tool: AgentTool, output: string | undefined): Check {
  if (output === undefined) return { status: "info", message: `${tool.name}: not installed` };
  const version = parseVersion(output);
  if (!version) return { status: "warn", message: `${tool.name}: installed, but its version couldn't be read` };
  const problem = tool.problem?.(version.major, version.minor);
  const label = `${tool.name} ${formatVersion(version)}`;
  return problem ? { status: "warn", message: `${label}: ${problem}` } : { status: "ok", message: label };
}

function checkAnyTool(outputs: (string | undefined)[]): Check[] {
  if (outputs.some((output) => output !== undefined)) return [];
  return [
    {
      status: "warn",
      message: "No supported agent tool found: Hum runs inside Claude Code, Codex CLI or OpenCode",
    },
  ];
}

function checkHum(current: string, latest: LatestRelease | undefined, installed: AgentTool[]): Check {
  if (latest === undefined) {
    return { status: "info", message: `Hum ${current}: a development copy, not checked against releases` };
  }
  switch (latest.kind) {
    case "unreachable":
      return { status: "warn", message: `Hum ${current}: couldn't reach GitHub to check for a newer release` };
    case "none":
      return { status: "ok", message: `Hum ${current}: no release published yet` };
    case "found": {
      const have = parseVersion(current);
      const want = parseVersion(latest.version);
      if (!have || !want || compareVersions(have, want) >= 0) {
        return { status: "ok", message: `Hum ${current}: up to date` };
      }
      return {
        status: "warn",
        message: `Hum ${current}: version ${latest.version} is available`,
        fix: (installed.length > 0 ? installed : AGENT_TOOLS).map((tool) => `${tool.name}: ${tool.update}`),
      };
    }
  }
}

const SYMBOL: Record<CheckStatus, string> = { ok: "✓", info: "–", warn: "!", fail: "✗" };

export function formatReport(checks: Check[]): string {
  const lines = ["Hum doctor", ""];
  for (const check of checks) {
    lines.push(`${SYMBOL[check.status]} ${check.message}`);
    for (const fix of check.fix ?? []) lines.push(`    ${fix}`);
  }
  const problems = checks.filter((check) => check.status === "warn" || check.status === "fail").length;
  lines.push("", problems === 0 ? "No problems found." : `${problems} problem${problems === 1 ? "" : "s"} found.`);
  return `${lines.join("\n")}\n`;
}

/** The doctor fails (non-zero exit) only on problems that stop Hum from working. */
export function doctorExitCode(checks: Check[]): number {
  return checks.some((check) => check.status === "fail") ? 1 : 0;
}
