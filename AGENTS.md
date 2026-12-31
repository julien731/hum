# Instructions for AI agents working on Hum

Hum is a framework for building software with AI agents. It is pre-alpha. Read [PRINCIPLES.md](PRINCIPLES.md) before proposing design changes.

## Hard rules

- **Original work.** You may study other projects for ideas, but never copy or closely paraphrase their code, prompts, templates or docs into Hum. Reuse something only if its license is compatible with MIT, and credit it. See [CONTRIBUTING.md](CONTRIBUTING.md).
- **Public repository.** Never commit private data: measurements or examples from private projects, secrets, personal information. Fixtures use made-up projects.
- **Every supported tool.** Workflows must work in Claude Code, Codex CLI and OpenCode. Don't use a feature only one of them has without a fallback for the others.

## Stack

- TypeScript on Node for the `hum` CLI.
- Workflows are written once as Agent Skills (`SKILL.md`) and installed into each tool through its plugin system.

## Where things go

- `hum/` holds Hum's own specs and plans. Read the relevant spec and plan before working on a milestone. The current one is [M2](hum/specs/m2-end-to-end/plan.md); [M1](hum/specs/m1-data-model/plan.md) is done.
- Specs, plans and `hum/config.yaml` follow [docs/formats.md](docs/formats.md). After editing one, run `node plugin/scripts/hum.js validate` (after `npm run build`).
- `plugin/` is the only folder that ships. Skills go in `plugin/skills/<name>/SKILL.md`; the CLI source is in `src/` and is built into `plugin/scripts/hum.js`. See [CONTRIBUTING.md](CONTRIBUTING.md#repository-layout) for the full layout and the rules a skill must follow to work in every tool.
- A command that reads the control room opens the project with `openProject` from `src/project/` and nothing else: it refuses when `hum/config.yaml` isn't the copy on the default branch of `origin`'s repository, before the control room is read. A test fails if a command under `src/cli/` opens a control room itself. See [CONTRIBUTING.md](CONTRIBUTING.md#control-rooms).
- `src/control-room/` holds the control-room contract, sync and the adapters, and `src/trust/` decides whose input counts. Read a control room only through `readTrusted`, never an adapter's `readState`: text from untrusted people must not reach sync or an agent. See [CONTRIBUTING.md](CONTRIBUTING.md#control-rooms).
- `src/code-host/` reads pull requests, and `src/scheduler/` works out what comes next from them, the approved plans and the control room. Read pull requests only through `readItemPullRequests`, never a code host's `listPullRequests`: an outsider's pull request must not pass for an item's. Read their comments only through `readTrustedComments`, never `listPullRequestComments`. See [CONTRIBUTING.md](CONTRIBUTING.md#control-rooms).
- `src/runs/` holds an item's run: its record, its limits, its budget line and what the hooks answer. Where an item stands is read from the control room and the code host each time; the copy under `.git/hum/` is only for the hooks, and a command must behave the same with it deleted. `hum hook` never opens the project or the network. See [CONTRIBUTING.md](CONTRIBUTING.md#runs-and-hooks).
- `src/checks/` holds the guard on tests, the comment check and the changes a reviewer is always shown. They read a branch through a `Comparison`, never git itself, and `src/runs/check.ts` and `src/runs/push.ts` are the steps that run them. See [docs/build.md](docs/build.md).
- `src/agents/` runs a prompt in an agent tool with nobody in the session. Start an agent tool only through the `Launcher`, never a child process of your own, and use the `MemoryLauncher` in tests: no test calls a real model. `npm run test:tools` and the pairing trial start sessions with a command line of their own, so they run them with `runToEnd` from `local.ts`, which stops a tool with everything it started.
- `src/review/` holds the review's filter, the reviewer's choice, the result and the comment it leaves, and `src/runs/review.ts`, `qa.ts` and `ready.ts` are the steps. Read a review's result only through `postedReviews` in `src/runs/posted.ts`: anyone can copy a review's comment. The `review` and `qa` skills are read by the CLI at run time as the prompt of those runs, so they must ship and stand on their own. See [docs/review.md](docs/review.md).
- `src/planning/` reads the git history for `hum shared-files`. The `spec` and `plan` skills hold an example and a template of the documents they write, and tests validate both: when a format in `src/formats/` changes, change them too. See [docs/planning.md](docs/planning.md).
- `src/metrics/` works out what `hum metrics` prints from the trusted run records and the code host, and changes nothing. A figure Hum has no fact for is left out: never estimated, never shown as zero. Read the changes people asked for on a pull request only through `readTrustedChangeRequests`, never `listChangeRequests`. See [docs/measurements.md](docs/measurements.md).
- The GitHub adapter in `src/control-room/github/` reaches GitHub only through the `GitHubClient` interface, and its tests run against the in-memory GitHub in `test/control-room/github/`. Tests never call the real GitHub unless a local `.env` asks for it. See [CONTRIBUTING.md](CONTRIBUTING.md#the-github-adapter).
- Never put skills, agents or plugin config in `.claude/`, `.agents/`, `.codex/`, `.opencode/` or an `opencode.json`. Agent tools load those automatically, so contributors would run Hum's unreleased workflows by accident.

## Code comments

Comment only what the code can't say (an invariant, a hidden constraint, a workaround and its reason), once, in the present tense. No work item, acceptance criterion or pull request numbers, no story of the change, no future work. Point at a business rule or technical decision only with its spec's key, as in `M2/BR-1`. Older code that breaks this rule is not a model to follow. See [CONTRIBUTING.md](CONTRIBUTING.md#code-comments).

## Before you finish

- `npm run check` must pass: typecheck, lint, build and tests.
- If you changed a skill or the packaging, also run `npm run test:tools`, which runs the skills in every installed agent tool. It is local only and calls real models.
- `npm run test:pairings` is the pairing trial. It calls real models for hours and spends the maintainer's money, so it is the maintainer's to run: change it with its tests in `test/pairings/`, which use fakes.
- Adding a dependency needs the maintainer's approval first.
