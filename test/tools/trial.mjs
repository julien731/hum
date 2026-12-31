// The part of `npm run test:tools` that builds an item for real: the trial project
// (test/fixtures/trial-project/) goes to the sandbox repository `.env` names, and agent tools take
// its item from ready to a pull request a person can review: built, reviewed by another tool where
// one is installed, checked by running it, and handed over.
//
// A run keeps to its own namespace, so runs never see each other's work:
//   - its projects live under `trials/<run>/` on the sandbox's default branch, which they reach
//     through one merged pull request, since merging is what approves a plan;
//   - each project has its own spec key and feature name, so its item, its branch and its issues
//     are nobody else's.
// When the run ends, its pull requests and issues are closed, its branches deleted and its folder
// taken off the default branch.
//
// The token reaches git and the agent sessions through their environment only. It is never written
// to a file or put in a command line, and it is cut out of any output that gets printed.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";

const API_VERSION = "2026-03-10";
const PROJECT = "test/fixtures/trial-project";
const FEATURE = "pantry-totals";
const KEY = "PT";
const MADE_UP_REPOSITORY = "example-org/pantry";
const TOOL_NAMES = { claude: "Claude Code", codex: "Codex CLI", opencode: "OpenCode" };
// How long a session that was told to stop, and what it started, may take before they are killed. A
// `hum` the session was running gives the tool it started five seconds, and has to outlive it.
export const SESSION_GRACE_MS = 15_000;
/** How `hum/config.yaml` names each tool. */
export const TOOL_IDS = { claude: "claude-code", codex: "codex", opencode: "opencode" };
/** The tool that reviews what each tool built, as Hum chooses it when the project doesn't say. */
export const REVIEWERS = { claude: "codex", codex: "claude", opencode: "opencode" };
/** The model each tool reviews and runs the QA pass with, unless `.env` names another. */
const MODELS = { claude: "sonnet", codex: "gpt-6-luna", opencode: "opencode/deepseek-v4.1-flash-free" };
const MODEL_VARIABLES = {
  claude: "HUM_TEST_CLAUDE_MODEL",
  codex: "HUM_TEST_CODEX_MODEL",
  opencode: "HUM_TEST_OPENCODE_MODEL",
};
const NOT_INDEPENDENT = "This review was not independent";

const SANDBOX_README = [
  "# Hum's sandbox",
  "",
  "Hum's own tests write to this repository: they open and close issues, push branches and merge pull",
  "requests. Nothing here is real work.",
  "",
].join("\n");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const CI_PASSED = ["success", "neutral", "skipped"];
const CI_WAIT_MS = 5 * 60_000;
const CI_POLL_MS = 10_000;

/**
 * The sandbox `.env` asks for, or undefined when it asks for none. Only the file in this checkout
 * counts, as for `npm run test:github`: the same variables set in the shell are not read.
 */
export function readSandbox(root) {
  const asked = readAsked(root);
  const repository = asked.HUM_TEST_GITHUB_REPO;
  const token = asked.HUM_TEST_GITHUB_TOKEN;
  if (!repository || !token) return undefined;
  const own = /^\s*repository:\s*["']?([\w.-]+\/[\w.-]+)/m.exec(readFileSync(join(root, "hum/config.yaml"), "utf8"));
  if (own?.[1]?.toLowerCase() === repository.toLowerCase()) {
    throw new Error(`HUM_TEST_GITHUB_REPO is ${repository}, this project's own control room. Use a sandbox.`);
  }
  return { repository, token };
}

function readAsked(root) {
  const file = join(root, ".env");
  return existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
}

/** The model each tool runs a review or a QA pass with: `.env` can name another for a tool. */
export function readModels(root) {
  const asked = readAsked(root);
  return Object.fromEntries(
    Object.entries(MODELS).map(([tool, model]) => [tool, asked[MODEL_VARIABLES[tool]] || model]),
  );
}

/**
 * The `roles` a trial project gets. Without `otherFamily`, no tool has a model to review another's
 * work with, so the review falls back to the builder's own.
 */
export function trialRoles(models, otherFamily) {
  const lines = Object.entries(models).map(([tool, model]) => `    ${TOOL_IDS[tool]}: ${model}`);
  return [
    "roles:",
    "  strong-reasoning:",
    ...lines,
    ...(otherFamily ? ["  different-family:", ...lines] : []),
    "",
  ].join("\n");
}

/** What a trial's project gets on top of the fixture's settings: its roles, then any settings of its own. */
const trialSettings = (models, trial) => `${trialRoles(models, trial.otherFamily)}${trial.settings ?? ""}`;

/** Every file of the trial project, by its path in the project. */
export function trialFiles(root) {
  const from = join(root, PROJECT);
  const walk = (folder) =>
    readdirSync(join(from, folder), { withFileTypes: true }).flatMap((entry) => {
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      return entry.isDirectory() ? walk(path) : [[path, readFileSync(join(from, path), "utf8")]];
    });
  return Object.fromEntries(walk(""));
}

/**
 * The trial project under a spec key and a feature name of its own, with the sandbox as its control
 * room and, when `roles` is given, that section in its settings. Only hum/ changes: the code is the
 * same in every namespace.
 */
export function namespaced(files, { key, feature, repository, roles }) {
  const renamed = {};
  for (const [path, text] of Object.entries(files)) {
    if (!path.startsWith("hum/")) {
      renamed[path] = text;
      continue;
    }
    const to = path.replace(`hum/specs/${FEATURE}/`, `hum/specs/${feature}/`);
    renamed[to] = text
      .replaceAll(MADE_UP_REPOSITORY, repository)
      .replace(new RegExp(`(?<![\\w-])${KEY}(?![\\w])`, "g"), key);
  }
  if (roles !== undefined) renamed["hum/config.yaml"] = `${renamed["hum/config.yaml"].trimEnd()}\n${roles}`;
  return renamed;
}

/**
 * What CI's runs on a commit say is wrong, or undefined. A run that hasn't ended hasn't passed, so a
 * build isn't taken for one with passing checks while one is still going.
 */
export function wrongInRuns(runs) {
  const named = (some) => some.map((one) => one.name).join(", ");
  const going = runs.filter((one) => one.status !== "completed");
  if (going.length > 0) return `CI hasn't finished on the last commit: ${named(going)}`;
  const failing = runs.filter((one) => !CI_PASSED.includes(one.conclusion));
  return failing.length > 0 ? `CI fails on the last commit: ${named(failing)}` : undefined;
}

/** The review a hand-over's comments hold for an item, as `hum item review` left it: the last one. */
export function reviewIn(comments, item) {
  const reviews = comments.flatMap((comment) => {
    const json = /^<!-- hum:review (\{.*\}) -->\s*$/m.exec(comment.body ?? "")?.[1];
    if (json === undefined) return [];
    try {
      const review = JSON.parse(json);
      return review.item === item ? [review] : [];
    } catch {
      return [];
    }
  });
  return reviews.at(-1);
}

/** What is wrong with the evidence in a pull request's description, or undefined. */
function wrongInEvidence(trial, pull, builders) {
  const body = pull.body ?? "";
  const sha = pull.head.sha;
  if (!body.includes(`<!-- hum:evidence item=${trial.item} -->`)) return "the description isn't the item's evidence";
  if (!body.includes(`**Commit:** ${sha}`)) return "the evidence isn't for the last commit pushed";
  const unchecked = ["Tests", "The guard on tests", "The comment check"].find(
    (check) => !body.includes(`- ${check}: passed`),
  );
  if (unchecked !== undefined) return `the evidence doesn't show "${unchecked}" as passed`;
  const unnamed = builders.find((tool) => !body.includes(TOOL_NAMES[tool]));
  if (unnamed !== undefined) return `the evidence doesn't say ${TOOL_NAMES[unnamed]} built it`;
  if (!body.includes(`## Review\n\n**Commit:** ${sha}\n`))
    return "the evidence has no Review section for the last commit";
  if (!body.includes("The QA pass passed.")) return "the evidence doesn't say the QA pass passed";
  if (body.includes(NOT_INDEPENDENT) === trial.independent) {
    return `the evidence ${trial.independent ? "says" : "doesn't say"} the review was not independent`;
  }
  return undefined;
}

/** What is wrong with the review a pull request's comments hold, or undefined. */
function wrongInReview(trial, sha, comments) {
  const review = reviewIn(comments, trial.item);
  if (review === undefined) return "the pull request has no review comment";
  if (review.commit !== sha) return "the last review isn't of the last commit pushed";
  if (review.result !== "passes") return "the last review didn't pass";
  if (review.independent !== trial.independent) {
    return `the review ${review.independent ? "was" : "wasn't"} independent, and the other way round was expected`;
  }
  return undefined;
}

/**
 * What is wrong with a pull request that was handed to a person, as its description and its
 * comments read, or undefined. `trial.independent` says whether another family had to review it.
 */
export function wrongInHandOver(trial, pull, comments, builders) {
  if (pull.draft) return "the pull request is still a draft: `hum item ready` didn't hand it over";
  return wrongInEvidence(trial, pull, builders) ?? wrongInReview(trial, pull.head.sha, comments);
}

/**
 * A run's ID and the projects it will build: one for each tool, and one that changes hands.
 * `onMachine` names every tool this machine has, whichever of them build: a build's review is
 * independent when the tool that reviews it is there. The project that changes hands has no model
 * for another family, so its review falls back.
 */
export function planTrials(tools, onMachine = tools) {
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const random = randomBytes(3).toString("hex");
  const run = `${stamp}-${random}`;
  const trial = (name, index) => {
    const key = `T${random.toUpperCase()}${index}`;
    return { name, key, item: `${key}-1`, feature: `pantry-${random}-${index}`, branch: `hum/${key}-1` };
  };
  return {
    run,
    builds: tools.map((tool, index) => ({
      tool,
      ...trial(tool, index),
      otherFamily: true,
      independent: onMachine.includes(REVIEWERS[tool]),
    })),
    handover:
      tools.length > 1
        ? {
            from: tools[0],
            to: tools.at(-1),
            ...trial("handover", tools.length),
            otherFamily: false,
            independent: false,
          }
        : undefined,
  };
}

/**
 * The sandbox, as the account the token belongs to. `temp(name)` makes a temporary folder and
 * `script` is the built CLI.
 */
export function openSandbox({ root, repository, token, models, run, script, temp }) {
  const [owner] = repository.split("/");
  const started = new Date(Date.now() - 5 * 60_000).toISOString();
  const folder = `trials/${run}`;
  const url = `https://github.com/${repository}.git`;
  const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
  // A session runs outside its tool's sandbox, so no other GitHub credential of the shell that
  // started the run goes with it: the GitHub CLI, for one, takes GH_TOKEN before GITHUB_TOKEN.
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(?:GH|GITHUB)_/.test(name) && !/^GIT_CONFIG_/.test(name)),
  );
  /** What a session, or git, needs to reach the sandbox. */
  const env = {
    ...inherited,
    GITHUB_TOKEN: token,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  };
  const scrub = (text) => String(text).replaceAll(token, "[token]").replaceAll(basic, "[token]");

  function git(cwd, ...args) {
    try {
      return execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    } catch (error) {
      throw new Error(`git ${args[0]} failed: ${scrub(error.stderr ?? error.message).trim()}`);
    }
  }

  /** Hum's own CLI in a project of the sandbox. It never throws: a refusal is an answer. */
  function hum(cwd, ...args) {
    try {
      const output = execFileSync("node", [script, ...args], { cwd, env, encoding: "utf8", stdio: "pipe" });
      return { ok: true, output };
    } catch (error) {
      return { ok: false, output: scrub(`${error.stdout ?? ""}${error.stderr ?? error.message}`) };
    }
  }

  async function api(method, path, body) {
    const response = await fetch(`https://api.github.com/repos/${repository}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": API_VERSION,
        "user-agent": "hum-test-tools",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const answer = response.status === 204 ? undefined : await response.json().catch(() => undefined);
    if (!response.ok) {
      const error = new Error(`GitHub answered ${response.status} to ${method} ${path}: ${answer?.message ?? ""}`);
      error.status = response.status;
      throw error;
    }
    return answer;
  }

  function clone(name) {
    const dir = temp(name);
    git(dir, "clone", "--quiet", "--no-tags", url, ".");
    git(dir, "config", "user.name", "Hum trial");
    git(dir, "config", "user.email", "trial@hum.invalid");
    // OpenCode is pointed at the plugin by a file in the project, which is no part of the work.
    appendFileSync(join(dir, ".git/info/exclude"), "opencode.json\n");
    return dir;
  }

  /** Gives a sandbox with no commit yet its default branch: a pull request needs one to merge into. */
  function begin(dir, branch) {
    try {
      git(dir, "rev-parse", "--verify", "--quiet", "HEAD");
      return;
    } catch {
      // No commit yet.
    }
    git(dir, "symbolic-ref", "HEAD", `refs/heads/${branch}`);
    writeFileSync(join(dir, "README.md"), SANDBOX_README);
    git(dir, "add", "--", "README.md");
    git(dir, "commit", "--quiet", "--no-verify", "-m", "docs: what this repository is for");
    git(dir, "push", "--quiet", "origin", `refs/heads/${branch}:refs/heads/${branch}`);
  }

  /** Brings a branch to the default branch the way a person approves a plan: a merged pull request. */
  async function merge(branch, title, base) {
    const pull = await api("POST", "/pulls", {
      title,
      head: branch,
      base,
      body: "Opened by `npm run test:tools` in the Hum repository. The run cleans up after itself.",
    });
    let refused;
    // GitHub takes a moment to work out whether a new pull request can be merged, and a repository
    // can turn any of the three ways of merging off.
    for (let attempt = 0; attempt < 6; attempt++) {
      for (const method of ["squash", "merge", "rebase"]) {
        try {
          await api("PUT", `/pulls/${pull.number}/merge`, { merge_method: method });
          await api("DELETE", `/git/refs/heads/${branch}`).catch(() => {});
          return;
        } catch (error) {
          refused = error;
          if (error.status !== 405 && error.status !== 409) throw error;
        }
      }
      await wait(3000);
    }
    throw refused;
  }

  const pullsOf = (trial, state) => api("GET", `/pulls?head=${owner}:${trial.branch}&state=${state}&per_page=100`);
  let base;
  let seed;
  let published = false;

  /** What is wrong with CI on a build's last commit, or undefined. Runs still going are waited for. */
  async function wrongInCi(pull) {
    let runs = [];
    for (let waited = 0; ; waited += CI_POLL_MS) {
      ({ check_runs: runs } = await api("GET", `/commits/${pull.head.sha}/check-runs?per_page=100`));
      if (runs.every((one) => one.status === "completed") || waited >= CI_WAIT_MS) break;
      await wait(CI_POLL_MS);
    }
    return wrongInRuns(runs);
  }

  /** What is wrong with the code a build pushed: the item's file is there, and the project's tests pass. */
  function wrongOnBranch(trial, pull) {
    git(seed, "fetch", "--quiet", "origin", `refs/heads/${trial.branch}`);
    git(seed, "checkout", "--quiet", "--detach", pull.head.sha);
    const cwd = join(seed, folder, trial.name);
    if (!existsSync(join(cwd, "src/totals.js"))) return "the branch has no src/totals.js";
    try {
      execFileSync("npm", ["test"], { cwd, stdio: "pipe", timeout: 120_000 });
    } catch (error) {
      return `the project's tests fail on the last commit:\n${String(error.stdout ?? error.message).slice(-2000)}`;
    }
    return undefined;
  }

  /** Closes a feature's record, an item's, and what a session reported while it built the item. */
  async function closeIssues(trials) {
    const marks = trials.flatMap((trial) => [
      `"feature":"${trial.feature}"`,
      `"item":"${trial.item}"`,
      `"foundIn":"${trial.item}"`,
      `"filedBy":"${trial.item}-`,
    ]);
    const ofTheRun = (issue) => !issue.pull_request && marks.some((mark) => (issue.body ?? "").includes(mark));
    for (let page = 1; page <= 10; page++) {
      const issues = await api("GET", `/issues?state=open&since=${started}&per_page=100&page=${page}`);
      for (const issue of issues.filter(ofTheRun)) {
        await api("PATCH", `/issues/${issue.number}`, { state: "closed", state_reason: "not_planned" });
      }
      if (issues.length < 100) break;
    }
  }

  return {
    env,
    scrub,

    /** Puts the run's projects on the default branch and syncs each one, so its item is ready. */
    async publish(trials) {
      base = (await api("GET", "")).default_branch;
      seed = clone("trial-seed");
      begin(seed, base);
      const files = trialFiles(root);
      for (const trial of trials) {
        const project = namespaced(files, {
          key: trial.key,
          feature: trial.feature,
          repository,
          roles: trialSettings(models, trial),
        });
        for (const [path, text] of Object.entries(project)) {
          const file = join(seed, folder, trial.name, path);
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, text);
        }
      }
      const branch = `trial/${run}`;
      git(seed, "checkout", "--quiet", "-b", branch);
      git(seed, "add", "--", folder);
      git(seed, "commit", "--quiet", "--no-verify", "-m", `test: trial ${run}`);
      git(seed, "push", "--quiet", "origin", `refs/heads/${branch}:refs/heads/${branch}`);
      await merge(branch, `Trial ${run}`, base);
      published = true;
      git(seed, "fetch", "--quiet", "origin", base);
      git(seed, "checkout", "--quiet", "--detach", `origin/${base}`);
      for (const trial of trials) {
        const cwd = join(seed, folder, trial.name);
        let synced = hum(cwd, "sync");
        // GitHub can take a few seconds to tie a merged commit to its pull request, and until then
        // the plan doesn't count as approved.
        for (let attempt = 0; attempt < 8 && !synced.output.includes(trial.item); attempt++) {
          await wait(5000);
          synced = hum(cwd, "sync");
        }
        if (!synced.ok || !synced.output.includes(trial.item)) {
          throw new Error(`\`hum sync\` didn't create ${trial.item} in ${repository}:\n${synced.output}`);
        }
      }
    },

    /** A fresh clone of the sandbox, as a new session on another machine would have. Returns the project's root. */
    checkout(trial, name) {
      return join(clone(`trial-${name}`), folder, trial.name);
    },

    /** Whether the item's pull request is open yet. */
    async pushed(trial) {
      return (await pullsOf(trial, "open")).length > 0;
    },

    /**
     * What is wrong with where the item stands, or nothing: it must have one open pull request,
     * marked ready, whose description is the evidence for its last commit with every check, the
     * review and the QA pass passed, a review comment for that commit, and the project's own tests
     * must pass on it. `builders` are the tools the evidence must name.
     */
    async wrongWith(trial, builders) {
      const pulls = await pullsOf(trial, "open");
      if (pulls.length !== 1) return `${trial.item} has ${pulls.length} open pull requests, not one`;
      const [pull] = pulls;
      const comments = await api("GET", `/issues/${pull.number}/comments?per_page=100`);
      return wrongInHandOver(trial, pull, comments, builders) ?? (await wrongInCi(pull)) ?? wrongOnBranch(trial, pull);
    },

    /** Takes the run out of the sandbox. Returns what it couldn't remove. */
    async cleanup(trials) {
      const left = [];
      const attempt = async (what, action) => {
        try {
          await action();
        } catch (error) {
          left.push(`${what} (${scrub(error.message)})`);
        }
      };
      for (const trial of trials) {
        await attempt(`the pull request of ${trial.item}`, async () => {
          for (const pull of await pullsOf(trial, "open")) {
            await api("PATCH", `/pulls/${pull.number}`, { state: "closed" });
          }
        });
        await attempt(`the branch ${trial.branch}`, () =>
          api("DELETE", `/git/refs/heads/${trial.branch}`).catch((error) => {
            if (error.status !== 404 && error.status !== 422) throw error;
          }),
        );
      }
      await attempt("the run's issues", () => closeIssues(trials));
      if (published) {
        await attempt(`the folder ${folder} on ${base}`, async () => {
          const branch = `trial/${run}-end`;
          git(seed, "fetch", "--quiet", "origin", base);
          git(seed, "checkout", "--quiet", "-B", branch, `origin/${base}`);
          git(seed, "rm", "--quiet", "-r", "--", folder);
          git(seed, "commit", "--quiet", "--no-verify", "-m", `test: end of trial ${run}`);
          git(seed, "push", "--quiet", "origin", `refs/heads/${branch}:refs/heads/${branch}`);
          await merge(branch, `End of trial ${run}`, base);
        });
      } else if (seed !== undefined) {
        await attempt(`the branch trial/${run}`, () =>
          api("DELETE", `/git/refs/heads/trial/${run}`).catch((error) => {
            if (error.status !== 404 && error.status !== 422) throw error;
          }),
        );
      }
      return left;
    },
  };
}
