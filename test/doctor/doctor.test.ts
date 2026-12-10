import { describe, expect, it } from "vitest";
import { makeDoctorCommand } from "../../src/cli/doctor.js";
import {
  type DoctorEnv,
  doctorExitCode,
  formatReport,
  type LatestRelease,
  runDoctor,
} from "../../src/doctor/doctor.js";
import { latestRelease, RELEASE_MANIFEST_URL } from "../../src/doctor/env.js";
import { bufferIo } from "../helpers.js";

const CLAUDE = "2.1.340 (Claude Code)";
const CODEX = "codex-cli 0.175.0";
const OPENCODE = "opencode v2.4.5";
const ALL_TOOLS: Record<string, string> = { claude: CLAUDE, codex: CODEX, opencode: OPENCODE };

function env(overrides: {
  node?: string;
  hum?: string;
  tools?: Record<string, string>;
  latest?: LatestRelease;
}): DoctorEnv & { releaseChecks: number } {
  const tools = overrides.tools ?? ALL_TOOLS;
  const result = {
    nodeVersion: overrides.node ?? "22.23.2",
    humVersion: overrides.hum ?? "1.2.0",
    minNodeMajor: 22,
    releaseChecks: 0,
    toolVersion: async (command: string) => tools[command],
    latestRelease: async () => {
      result.releaseChecks++;
      return overrides.latest ?? { kind: "found", version: "1.2.0" };
    },
  };
  return result;
}

async function report(e: DoctorEnv) {
  const checks = await runDoctor(e);
  return { checks, text: formatReport(checks), exit: doctorExitCode(checks) };
}

describe("hum doctor", () => {
  it("reports everything fine when all is current", async () => {
    const { text, exit } = await report(env({}));
    expect(text).toContain("✓ Node.js 22.23.2");
    expect(text).toContain("✓ Claude Code 2.1.340");
    expect(text).toContain("✓ Codex CLI 0.175.0");
    expect(text).toContain("✓ OpenCode 2.4.5");
    expect(text).toContain("✓ Hum 1.2.0: up to date");
    expect(text).toContain("No problems found.");
    expect(exit).toBe(0);
  });

  it("fails below the minimum Node.js version", async () => {
    const { text, exit } = await report(env({ node: "20.11.0" }));
    expect(text).toContain("✗ Node.js 20.11.0 is too old: Hum needs 22 or later");
    expect(exit).toBe(1);
  });

  it("shows missing tools as information, not problems", async () => {
    const { text, exit } = await report(env({ tools: { claude: CLAUDE } }));
    expect(text).toContain("– Codex CLI: not installed");
    expect(text).toContain("– OpenCode: not installed");
    expect(text).toContain("No problems found.");
    expect(exit).toBe(0);
  });

  it("warns when no agent tool is installed", async () => {
    const { text, exit } = await report(env({ tools: {} }));
    expect(text).toContain("! No supported agent tool found");
    expect(exit).toBe(0);
  });

  it("warns about unsupported tool versions", async () => {
    const { text } = await report(env({ tools: { codex: "codex-cli 0.120.3", opencode: "opencode v1.9.0" } }));
    expect(text).toContain("! Codex CLI 0.120.3: Hum is tested with Codex CLI 0.175 or later");
    expect(text).toContain("! OpenCode 1.9.0: Hum's OpenCode plugin needs OpenCode 2.x");
  });

  it("gives the update command for each installed tool when a newer release exists", async () => {
    const { text } = await report(
      env({
        tools: { claude: CLAUDE, opencode: OPENCODE },
        latest: { kind: "found", version: "1.3.0" },
      }),
    );
    expect(text).toContain("! Hum 1.2.0: version 1.3.0 is available");
    expect(text).toContain("Claude Code: claude plugin update hum@hum");
    expect(text).toContain("OpenCode: opencode plugin update @julien731/hum");
    expect(text).not.toContain("codex plugin marketplace upgrade");
    expect(text).toContain("1 problem found.");
  });

  it("sees beta.10 as newer than beta.9", async () => {
    const { text } = await report(env({ hum: "1.0.0-beta.9", latest: { kind: "found", version: "1.0.0-beta.10" } }));
    expect(text).toContain("! Hum 1.0.0-beta.9: version 1.0.0-beta.10 is available");
  });

  it("lists every tool's update command when no tool is installed", async () => {
    const { text } = await report(env({ tools: {}, latest: { kind: "found", version: "2.0.0" } }));
    expect(text).toContain("codex plugin marketplace upgrade hum");
  });

  it("works offline and says it couldn't check", async () => {
    const { text, exit } = await report(env({ latest: { kind: "unreachable" } }));
    expect(text).toContain("! Hum 1.2.0: couldn't reach GitHub to check for a newer release");
    expect(exit).toBe(0);
  });

  it("handles a project with no release yet", async () => {
    const { text } = await report(env({ latest: { kind: "none" } }));
    expect(text).toContain("✓ Hum 1.2.0: no release published yet");
  });

  it("doesn't check releases for a development copy", async () => {
    const e = env({ hum: "0.0.0-dev" });
    const { text } = await report(e);
    expect(text).toContain("– Hum 0.0.0-dev: a development copy");
    expect(e.releaseChecks).toBe(0);
  });

  it("runs as a CLI command", async () => {
    const io = bufferIo();
    const code = await makeDoctorCommand(() => env({ node: "18.0.0" })).run([], io);
    expect(code).toBe(1);
    expect(io.stdout).toMatch(/^Hum doctor\n/);
  });
});

describe("latestRelease", () => {
  const respond = (status: number, body: unknown) =>
    (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;

  it("reads the version from the release branch's manifest", async () => {
    let requested = "";
    const fetchImpl = (async (url: string | URL | Request) => {
      requested = String(url);
      return new Response(JSON.stringify({ version: "1.4.0" }), { status: 200 });
    }) as typeof fetch;
    expect(await latestRelease(fetchImpl)).toEqual({ kind: "found", version: "1.4.0" });
    expect(requested).toBe(RELEASE_MANIFEST_URL);
  });

  it("treats a missing release branch as no release", async () => {
    expect(await latestRelease(respond(404, {}))).toEqual({ kind: "none" });
  });

  it("treats server errors, bad manifests and network failures as unreachable", async () => {
    expect(await latestRelease(respond(500, {}))).toEqual({ kind: "unreachable" });
    expect(await latestRelease(respond(200, { name: "x" }))).toEqual({ kind: "unreachable" });
    const failing = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect(await latestRelease(failing)).toEqual({ kind: "unreachable" });
  });
});
