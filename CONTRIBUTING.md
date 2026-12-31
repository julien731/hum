# Contributing to Hum

Thanks for your interest. Hum is pre-alpha and its design changes often, so please **open an issue before writing a pull request**. That way nobody spends time on something that is about to change.

## Original work

Learning from other projects is encouraged. Studying how other tools solve a problem, on your own or with an AI assistant, is a good way to find better ideas. What lands in Hum must still be written for Hum:

- **Take inspiration, not text.** Don't copy or closely paraphrase another project's code, prompts, templates or documentation.
- **Reuse only what the license allows, and credit it.** If a piece of another open-source project really is the best solution, check that its license is compatible with MIT, keep its copyright notice, and mention it in the pull request.

## No private data

This repository is public. Never commit:

- data from private projects, including measurements, logs or examples taken from them;
- secrets, tokens or credentials (secret scanning with push protection is on, but do not rely on it);
- personal information about anyone.

Test fixtures and examples use made-up projects.

## AI-assisted contributions

Hum is built with AI agents, and contributions written with AI assistance are welcome. You are still responsible for every line: read it, understand it and test it before you submit. The original-work rule applies to what the assistant writes too.

## Repository layout

Hum is built with Hum, so this repository holds both the framework and a project that uses it. **Only `plugin/` ships.**

| Folder | What it holds | Ships? |
|---|---|---|
| `plugin/` | What users install: skills, the plugin manifests, the OpenCode entry file and, on the `release` branch only, the built CLI | Yes |
| `.claude-plugin/` | The marketplace that Claude Code and Codex CLI install `plugin/` from | No |
| `src/` | The source of the `hum` CLI, in TypeScript | Built into `plugin/scripts/hum.js` |
| `test/` | Tests, with made-up projects in `test/fixtures/` | No |
| `tools/` | Build and release scripts | No |
| `docs/` | Reference documentation, such as the [file formats](docs/formats.md) | No |
| `hum/` | Hum's own specs and plans | No |
| `brand/` | The logo shown in the README | No |

Inside `plugin/`:

- `skills/<name>/SKILL.md`: one folder per workflow. It's the only entry point; there are no separate slash commands.
- `skills/review/` and `skills/qa/` are also read by the CLI when it runs: `hum item review` and `hum item qa` pass their text as the prompt of a run with nobody in the session. A package without them is broken, and a test checks that it holds them.
- `.claude-plugin/plugin.json`: read by both Claude Code and Codex CLI. Don't add Codex-specific manifests (`.codex-plugin/`, `.agents/plugins/`): Codex would use them instead of the shared ones.
- `package.json` and `opencode/server.js`: make the same folder the npm package and an OpenCode plugin. The entry file registers every skill, prefixed `hum-`.
- `hooks/hooks.json`: the hooks, read by both Claude Code and Codex CLI from this default place. OpenCode has no such file, so the entry file registers the same hooks in code. See [Runs and hooks](#runs-and-hooks).
- `scripts/hum.js`: the built CLI. Ignored by git on `main`.

**Never put skills, agents or plugin config in `.claude/`, `.agents/`, `.codex/`, `.opencode/` or an `opencode.json`,** anywhere in the repository. Agent tools load those automatically, so everyone working in the repository would run Hum's unreleased workflows. A test fails if one appears.

### Writing a skill

A skill must work unchanged in Claude Code, Codex CLI and OpenCode, and `test/packaging/skills-lint.test.ts` checks it:

- Frontmatter with `name` (the folder's name) and `description`, each on one line.
- To run the CLI, give the path relative to the skill's own folder: `node <skill folder>/../../scripts/hum.js <command>`. All three tools tell the model where the skill's folder is. Don't use `${CLAUDE_PLUGIN_ROOT}` or `` !`command` `` shell injection: they only work in Claude Code.
- A skill that runs a command declares `allowed-tools: Bash(node:*)`. Claude Code needs it to run the command without asking; the other tools ignore it.
- The main text is lean: the goal, the reasons and what "done" means. No instruction in capitals, and no asking the model to check its own work: checks belong to tools.
- A skill that needs a particular kind of model names its role, never a model: `metadata:` then `hum-role: strong-reasoning`, `fast-cheap` or `different-family`. Each project maps roles to models in `hum/config.yaml` ([formats](docs/formats.md#project-configuration)).
- The `spec` and `plan` skills show an example of the document they write, and keep a template of it in `references/`. Tests run `hum validate` on both, so change them together with the [formats](docs/formats.md).
- The `review` and `qa` skills stand on their own: their text is the whole instruction of a run in a tool that may not have Hum installed, so they run no `hum` command and point at no file of the plugin.

## Control rooms

A control room is the tool where people follow Hum's work and answer its questions: GitHub issues, for now. Hum reaches one through an adapter.

- `src/control-room/contract.ts` is the contract: what every adapter must do, and the shape of what it reads.
- `src/control-room/sync.ts` pushes a plan to any adapter. It's written once: an adapter stores and returns records, and never compares them with the plan itself.
- `src/control-room/memory/` is a complete adapter held in memory, which the tests use.
- `src/control-room/github/` is the GitHub adapter. [docs/github.md](docs/github.md) describes what it writes to a repository.
- `src/trust/` decides whose records, labels and comments Hum listens to: the owner, the people with write access, and the people listed in `hum/config.yaml`.
- `src/code-host/` is where pull requests are read: a small `CodeHost` interface, apart from the control room so that another control room can keep GitHub for the code. `github.ts` implements it on the `GitHubClient`, and `memory.ts` holds one in memory for the tests. Both run `codeHostContract` from `test/code-host/suite.ts`.
- `src/scheduler/` works out [what comes next](docs/next.md) from the approved plans, the pull requests and the control room. `hum next` prints its answer.
- `src/runs/` is [an item's run](docs/item.md): starting, carrying on, counting against the limits, stopping to ask, and what the hooks answer, and the steps that [check and push](docs/build.md) it.
- `src/checks/` holds the checks Hum runs itself on an item's branch: the guard on tests, the comment check, and the changes a reviewer is always shown. They read a `Comparison` of the branch with the default branch, never git, so every case is tested on two sets of files.
- `src/agents/` runs a prompt in an agent tool with nobody in the session. `launcher.ts` is the `Launcher` interface, and the only way a command starts an agent tool. `local.ts` starts the tools on the machine, with each one's command line in `commands.ts` and what it prints read in `parse.ts`. Its `runToEnd` is how a tool's process is run and stopped, with everything it started: `npm run test:tools` and the pairing trial, which start sessions with a command line of their own, run them through it too. `memory.ts` is the `MemoryLauncher` the tests use: no test calls a real model, and `test/agents/` runs `local.ts` against a fake tool that plays each tool's recorded output.
- `src/review/` holds what [the final review and the QA pass](docs/review.md) are made of, with no I/O: what the reviewer is handed and how deeply it reads (`filter.ts`), which tool and model review (`reviewer.ts`), the prompt (`prompt.ts`), the answer and the strict result (`result.ts`), and the comment a cycle leaves on the pull request (`comment.ts`). `src/runs/review.ts`, `qa.ts` and `ready.ts` are the steps. A review's result is read back only through `postedReviews` in `src/runs/posted.ts`, which reads trusted comments only. The result is worked out in code from the verdicts and the findings, never taken from the model.
- `src/planning/` suggests [shared-file rules](docs/planning.md#shared-file-rules) from the git history. `history.ts` reads git, and `shared-files.ts` counts and suggests with no I/O. Neither opens the project: `hum shared-files` works with no control room and no network.
- `src/metrics/` works out [the measurements](docs/measurements.md) that `hum metrics` prints. `read.ts` gathers the trusted run records and what the code host says of each item's pull request, `item.ts` and `groups.ts` work out the figures of an item and of a pairing with no I/O, and `render.ts` words them. A figure with no fact behind it is left out, which isn't zero. `comment-lines.ts` counts the comment lines a review cycle records.

Four rules:

- **Open a project only through `openProject`** in `src/project/`. It finds `hum/`, reads and validates `hum/config.yaml`, checks that the file is the copy on the default branch of the repository `origin` names, opens the control room and checks that Hum runs as a trusted account, in that order, so nothing is read from the control room with settings nobody has put on the default branch. Every command that reads a control room starts there; a test fails if a command under `src/cli/` imports an adapter, a code host, the GitHub client or the token itself. Tests pass `openProject` a `ProjectEnv` backed by the in-memory GitHub.
- **Read a control room only through `readTrusted`** in `src/trust/`, never through an adapter's `readState`. On a public repository anyone can open an issue or comment, so everything from untrusted people is dropped before sync, state or an agent sees it. A test fails if anything else in `src/` calls `readState`.
- **Read pull requests only through `readItemPullRequests`** in `src/code-host/items.ts`, never through a code host's `listPullRequests`. A pull request is an item's only when a trusted person opened it and its description carries the item's evidence marker. A test fails if anything else in `src/` calls `listPullRequests`. A pull request's comments are read the same way, only through `readTrustedComments` in the same file, never through `listPullRequestComments`: anyone can comment, and copy what a comment of Hum's looks like. The reviews that ask for changes are read only through `readTrustedChangeRequests`, never through `listChangeRequests`: anyone can leave one.
- **Every adapter runs the contract suite:** `controlRoomContract(name, factory)` from `test/control-room/contract-suite.ts`, the way `test/control-room/memory.test.ts` does. A case that should hold for every control room goes in the suite, not in one adapter's tests.

### The GitHub adapter

The adapter (`room.ts`) never calls GitHub itself. It goes through the small `GitHubClient` interface in `client.ts`, which has two implementations:

- `octokit.ts` talks to the real GitHub. It only translates requests and answers; keep logic out of it. Every request names the version of GitHub's REST API the client was written for (`API_VERSION`). When GitHub deprecates something, the live tests print the notice. The list of issues is read through the GraphQL API, because the REST list takes several seconds to show a new issue.
- `test/control-room/github/fake-github.ts` is a GitHub repository held in memory, with GitHub's own permission rules. The adapter's tests and the contract suite run against it in CI, with no network and no token.

When the adapter needs something new from GitHub, add it to the interface and to both implementations. `retry.ts` wraps a client to wait on rate limits and retry server errors, and `token.ts` finds the token (`GITHUB_TOKEN`, then `gh auth token`). Never print, log or store the token.

`hum sync` only pushes a plan that is [approved](docs/formats.md#approval). `src/model/approval.ts` decides that from what the default branch holds, which the client reads with `publishedFile`. The settings check reads `hum/config.yaml` the same way. Both read the repository the checkout's `origin` names, which can differ from the one holding the control room.

`body.ts` defines what Hum writes into issues and comments. An issue is one of Hum's records only if its body holds Hum's section, between the `<!-- hum:begin {…} -->` and `<!-- hum:end -->` markers. Hum never changes the text outside that section.

### Runs and hooks

Where an item stands is read each time from the control room and the code host, and written back to them. Three things follow:

- **Nothing about a run is stored on the machine.** `src/runs/cache.ts` keeps a copy of the run under `.git/hum/` for the hooks, and the mark each hook leaves for its session. Never read that copy to decide something a command does: a command must behave the same with the folder deleted.
- **A write names what it changes.** A comment Hum changes later (a question, a run's report) has a `ref` in what `readTrusted` returns, and the contract's methods take that `ref`. An adapter never searches a record for "the report of this run": anyone can post a comment that claims to be one.
- **The limits are held by the commands.** A step that counts against a limit goes through `countAgainstLimit` in `src/runs/item.ts`, which refuses, blocks the item and asks a person once the limit is reached. The checks and CI only know whether a round counts once they have their answer, so `src/runs/check.ts` and `src/runs/push.ts` count it themselves and stop the item through `stopOnLimit`, with the same refusal. The hooks only show the budget sooner: Codex CLI skips them until a person trusts them, so nothing may rest on them.

All three tools' hooks run one command, `hum hook`. It reads the event Claude Code and Codex CLI send on standard input, and OpenCode's entry file sends it the same shape. It must stay fast and silent: it runs at every tool call of every session, reads only `.git/HEAD` and the cache, never opens the project or the network, and prints nothing outside an item's branch. Its logic is in `src/runs/hook.ts`, with no I/O, so every case has a unit test. Whether each tool really runs the hooks is only known from `npm run test:tools`: the entry file's tests run on Node, where OpenCode's own process isn't.

## Code comments

Most code needs no comment. Agents take comments as facts and trust them over the code, so a comment that has gone stale, or that points at the wrong rule, misleads more than silence does. Agents also copy the density of comments they find, so every unneeded comment invites more.

- **Comment only what the code can't say:** an invariant, a hidden constraint, a workaround and its reason, or behaviour that would surprise a reader. Write it in the present tense.
- **Say each reason once,** where it applies, not in every file it touches. Reasoning that spans several files belongs in the spec or the plan.
- **Don't cite work items, acceptance criteria or pull requests** (`M1-4`, `AC-5`, `#7`). The commit and its pull request already link the code to its item, and `git blame` finds them.
- **Point at a business rule or a technical decision only with its spec's key,** as in `M2/BR-1` or `M2/TD-1`, and only when it explains code that would otherwise look wrong. Every spec and plan numbers from 1, so a bare `BR-1` can mean several rules.
- **Don't tell the story of the change** ("now", "no longer", "replaces the old …"), and don't describe future work. Work left to do is an issue, not a comment.
- **Leave out doc comments that repeat the name** they sit on.
- **Leave comments on code you didn't change,** unless they're wrong.

```ts
// Before: three IDs, the history of the change, and nothing the code doesn't already say.
// Plan M2-1, AC-6 (spec BR-1): read the copy from origin. Previously this used the repository
// that hum/config.yaml names; changed after review.
const repository = githubRepository(remote);

// After: only the reason, which the code can't show.
// Not the repository hum/config.yaml names: an edited file could point at a copy of itself.
const repository = githubRepository(remote);
```

## Development

You need Node.js 22 or later.

```sh
npm install
npm run build        # builds plugin/scripts/hum.js
npm run check        # typecheck, lint, build and test: what CI runs
node plugin/scripts/hum.js doctor
node plugin/scripts/hum.js validate   # checks hum/, as CI does
```

A lint warning fails the check, like an error. A function is limited to a cognitive complexity of 15: split one that scores higher. A `biome-ignore` comment must give its reason.

### Trying your working copy in each tool

Build first (`npm run build`), then:

- **Claude Code:** `claude --plugin-dir ./plugin`. Skills appear as `/hum:<name>`.
- **Codex CLI:** Codex only installs plugins from a marketplace, into its own cache. `npm run test:tools -- --only codex --keep` installs your working copy into a temporary Codex home and prints its folder; run `CODEX_HOME=<that folder> codex` to use it. Skills appear as `$hum:<name>`. Repeat after each change.
- **OpenCode:** in a scratch folder outside this repository, create an `opencode.json` containing `{"plugins": ["/absolute/path/to/hum/plugin"]}` and run `opencode` there. Skills appear as `hum-<name>`. If Hum is also installed globally, OpenCode refuses the second copy; remove the global one while testing.

## Tests

| Command | What it runs | Where |
|---|---|---|
| `npm test` | Unit tests, the control-room contract suite, the skill lint, the manifest checks, the package-contents check and the forbidden-folders check. Also fails when coverage of `src/` drops below the thresholds in `vitest.config.ts` | CI and locally |
| `node plugin/scripts/hum.js validate hum/` | Checks Hum's own specs and plans | CI and locally |
| `npm run test:tools` | Runs each skill from your working copy in every agent tool you have installed, and checks that it called the CLI. The `spec` and `plan` skills are judged by what they write: from a made-up idea and a made-up spec, each tool must leave a draft that passes `hum validate`, with what nobody decided as an open question, and a spike for the question that blocks an item (`--planning` runs only these). The `review` and `qa` skills call none, so each tool is asked for them by hand on a small made-up change that misses one acceptance criterion: it must give each criterion a verdict in the skill's words, not let the missed one pass, and, for `qa`, leave the checkout as it was. Then checks the hooks in a session on an item's branch: the agent sees the budget line, and a tool call is refused at a limit. Then starts each tool through the launcher in `src/agents/`, as a review or a QA pass does: a run without write access answers and writes nothing, one with write access writes, and one past its time limit is stopped. With a sandbox repository, each tool then [builds an item](#the-build-trial) there | Locally only |
| `npm run test:github` | Runs the control-room contract suite against a real GitHub repository, named in a local `.env` | Locally only |
| `npm run test:pairings` | [The pairing trial](docs/measurements.md#the-pairing-trial): each pairing of agent tool and model builds the trial project's item in the sandbox, without and with the extra structure, and the builds are printed side by side as `hum metrics` measures them. A pairing that isn't set up is reported as skipped | Locally only, by the maintainer |

`npm run test:tools` calls real models with your own logins, so it never runs in CI: this repository is public, and CI holds no model credentials or write tokens. It leaves your tool configuration alone (see the comment at the top of `test/tools/run.mjs`). A tool you don't have is reported as skipped. Run it before opening a pull request that changes a skill or the packaging.

### The build trial

Whether a tool can build an item with the `build` skill is only known by letting it build one. When `.env` names a sandbox repository ([below](#testing-against-the-real-github)), `npm run test:tools` goes on with a trial:

1. It puts a copy of the made-up project in `test/fixtures/trial-project/` on the sandbox's default branch for each installed tool, under `trials/<run>/`, through a pull request it merges itself, and syncs each copy. Every copy has its own spec key and feature name, so runs never share an item, a branch or an issue. A sandbox with no commit yet first gets a README on its default branch, since a pull request needs a branch to merge into.
2. Each tool builds its copy's item with the `build` skill, in a fresh clone, through its review and its QA pass to `hum item ready`. The trial then looks for itself: one open pull request, marked ready, whose description is the evidence for the last commit with every check passed, a Review section for that commit and a QA pass that passed; a review comment for that commit that passes; CI's runs on that commit finished with none failing, which it waits for up to five minutes; and the project's tests passing on that commit. The review must be independent when the tool that reviews the builder's work is on the machine, Codex CLI for Claude Code and the other way round, and say that it wasn't when it isn't.
3. One more copy changes hands. The first tool's session is ended as soon as its pull request exists, the last tool carries on in another clone, and the evidence must name both. This copy's settings give no tool a model for the `different-family` role, so its review falls back to the builder's tool and must say it was not independent.
4. It closes its pull requests and issues, deletes its branches and takes its folder off the default branch. `--keep` leaves them for you to look at.

Without a sandbox the trial is reported as skipped. It needs more from the token than the contract suite: read and write access to contents and pull requests as well as issues. The sessions are given that token, and no other GitHub token from your shell, and run without their tool's own sandbox, since a build commits and pushes. That is one more reason the token must reach the sandbox repository only, and a reason to run the trial on a machine where an agent session running as you is acceptable. A build runs three agent sessions, its own, its review and its QA pass, so a trial takes a good while for each tool.

Each copy's `roles` name one model for each tool, which its review and its QA pass run on. `.env` can name another for a tool, with `HUM_TEST_CLAUDE_MODEL`, `HUM_TEST_CODEX_MODEL` and `HUM_TEST_OPENCODE_MODEL`, as each tool names its models.

`test/tools/trial.mjs` holds the trial, and `test/tools/trial.test.ts` checks the parts of it that run without GitHub. `test/tools/planning.mjs` holds the idea and the spec the `spec` and `plan` skills are given, and `test/tools/planning.test.ts` checks how what they write is judged. `test/tools/by-hand.mjs` holds the change the `review` and `qa` skills are asked to judge by hand, and `test/tools/by-hand.test.ts` checks it and how an answer is read. `test/tools/launcher.mjs` holds the runs started through the launcher.

### The pairing trial

`npm run test:pairings` uses the same sandbox, the same made-up project and the same token as the build trial, and what is said there about the sessions holds for it too. It builds the item twice for each pairing, so it takes hours and spends real money on the models: it is run when a result is wanted, not to check a change. [docs/measurements.md](docs/measurements.md#the-pairing-trial) says what it needs, what it prints and where its results are published. `test/pairings/trial.mjs` holds it, and `test/pairings/trial.test.ts` runs it with the agent tools, the sandbox and `hum metrics` replaced by fakes. `test/pairings/sessions.mjs` starts the build sessions, and `test/pairings/sessions.test.ts` starts them with a fake in place of each tool.

### Testing against the real GitHub

The contract suite also runs against a real repository, to check that GitHub behaves the way the in-memory one assumes. It opens, labels and closes dozens of issues, so it needs a **public sandbox repository** kept for that, never a repository with real work in it. Copy `.env.example` to `.env`, which git ignores, and fill in:

- `HUM_TEST_GITHUB_REPO`: the sandbox, as `owner/name`;
- `HUM_TEST_GITHUB_TOKEN`: a fine-grained token of an account with write access, limited to the sandbox, with read and write access to issues;
- `HUM_TEST_GITHUB_OUTSIDER_TOKEN` (optional): a token of a second account with no role in the sandbox, to run the cases about untrusted people. Without it, they are reported as skipped.

Then run `npm run test:github`. Without a `.env`, the suite is reported as skipped, even if the same variables are set in your shell: only the file in this checkout turns it on. `npm test` never runs it, so CI doesn't either.

Each test case writes its own run ID into the issues it opens, so cases and runs never see each other's issues, and closes them when it ends. A run takes several minutes: GitHub slows down accounts that write a lot at once, and the suite waits when it does.

## Releasing

Releases are cut by hand with the **Release** workflow (Actions → Release → Run workflow, with the new version). It:

1. checks the version is higher than the last release and not yet tagged;
2. runs every check, sets the version in both plugin manifests and builds the CLI;
3. commits the result to the `release` branch, tags it `vX.Y.Z` and creates a GitHub release;
4. publishes `plugin/` to npm as `@julien731/hum`, after a maintainer approves the run in the protected `npm` environment. A prerelease such as `1.0.0-beta.1` is published under the `next` tag, so `latest` always stays a stable release. If only this step fails, re-run just the npm job: the earlier steps can't run twice for the same version.

`main` always carries the version `0.0.0-dev`. Claude Code and Codex CLI install from the `release` branch and only update when the version changes, so every release needs a new version. They also install prereleases, since a prerelease goes to the `release` branch like any other: the `next` tag only keeps it from npm's `latest`. Only cut a prerelease that is fit for every marketplace user.

One-time setup before the first release, done by the repository owner:

- create the `npm` environment (Settings → Environments) with a required reviewer;
- publish the first version of `@julien731/hum` to npm by hand, then add this repository's `release.yml` workflow as its trusted publisher on npmjs.com, so later releases need no npm token.

## Pull requests

- Keep one pull request to one change, and describe what it changes, why, and how you checked it.
- Follow the [principles](PRINCIPLES.md). If a change conflicts with one, discuss it in an issue first.
- A change that touches an agent workflow must work in every supported tool (Claude Code, Codex CLI and OpenCode), not just the one you use.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
