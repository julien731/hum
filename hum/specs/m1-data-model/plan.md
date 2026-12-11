---
status: approved
shared_files:
  - path: package.json
    rule: serial
    reason: Every item adds scripts or dependencies, and the lockfile can't be merged by hand.
  - path: package-lock.json
    rule: serial
    reason: Generated from package.json. On conflict, regenerate it instead of merging.
  - path: .github/workflows/ci.yml
    rule: serial
    reason: One CI pipeline; jobs depend on each other's order.
  - path: src/cli/commands.ts
    rule: add-only
    reason: The command registry. Each item adds its own command; combine both sides on conflict.
  - path: CONTRIBUTING.md
    rule: add-only
    reason: Each item documents its own part in its own section.
  - path: AGENTS.md
    rule: add-only
    reason: Same as CONTRIBUTING.md.
---

# M1 plan: data model, control room and packaging

This plan builds [the M1 spec](spec.md). It holds the technical decisions every item shares, then the four work items, in order.

**This file is also the first example of Hum's plan format.** The format is still a draft: M1-2 settles it, and this file is updated in that item to match, as its first real test. Until then, each work item is a section whose fenced `yaml` block holds what tools read (ID, type, dependencies, footprint), and whose text holds what people read.

## Technical decisions

These apply to every item. Changing one means changing this plan through a pull request first.

- **TD-1. Repository layout.** `plugin/` is the only folder that ships. `src/` holds the CLI source, `test/` the tests with made-up projects in `test/fixtures/`, `tools/` the build and release scripts, `docs/` the documentation for people, and `hum/` Hum's own specs and plans. Each folder is created by the first item that puts a real file in it.
- **TD-2. One plugin folder for all three tools.** Based on the packaging spike:
  - `.claude-plugin/marketplace.json` at the repository root and `plugin/.claude-plugin/plugin.json` serve both Claude Code and Codex CLI. No Codex-specific manifests, because Codex would use them instead of the shared ones.
  - The marketplace entry uses the `git-subdir` source: this repository's https URL, path `plugin`, ref `release`. Never the `github` source type, which Codex silently drops.
  - `plugin/package.json` and `plugin/opencode/server.js` make the same folder an OpenCode plugin and the npm package. The entry file registers every skill in `plugin/skills/`, with the ID prefixed `hum-`, and every agent in `plugin/agents/`. OpenCode 2.x only.
- **TD-3. Skills are the only entry point.** No separate slash commands. They are invoked as `/hum:<name>` in Claude Code, `$hum:<name>` in Codex and `hum-<name>` in OpenCode.
- **TD-4. Skills call the CLI by a path relative to their own folder:** `node <this skill's folder>/../../scripts/hum.js`. All three tools give the model the skill's folder; only Claude Code replaces `${CLAUDE_PLUGIN_ROOT}`. Skills never use `${CLAUDE_PLUGIN_ROOT}` or `!` shell injection. A skill that runs a command declares `allowed-tools` in its frontmatter, which Claude Code needs and the other tools ignore.
- **TD-5. Build output stays off `main`.** The CLI is built into `plugin/scripts/hum.js`, which is ignored by git on `main`. The release workflow builds it, bumps the version in `plugin/.claude-plugin/plugin.json` and `plugin/package.json`, commits to the `release` branch and tags the commit `vX.Y.Z`. Every release bumps the version, because Claude Code only updates when it changes.
- **TD-6. Toolchain.** TypeScript in strict mode, ES modules, Node.js 22 or later (OQ-4), npm with a committed lockfile. `esbuild` bundles the CLI into one file with no runtime dependencies left to install. `vitest` runs the tests and `@biomejs/biome` lints and formats. Runtime libraries, all bundled: `yaml`, `zod`, `@octokit/rest`. Any other dependency needs the owner's approval first.
- **TD-7. The `zod` schemas are the single definition of each format.** Types, validation and error messages all come from them, and `docs/formats.md` describes them for people.
- **TD-8. The adapter contract is a TypeScript interface plus a test suite.** The suite is one function that takes a factory for a fresh adapter, so every adapter runs exactly the same tests.
- **TD-9. The GitHub adapter talks to GitHub through a small client interface.** One implementation uses `@octokit/rest`; another is an in-memory GitHub used by the tests. The adapter's mapping logic is tested in CI without network access or secrets. The same tests then run against real GitHub when a test repository and token are provided (OQ-2).
- **TD-10. No model credentials or write tokens in CI.** The repository is public. CI runs only the tests that need neither. Tests that call a model (the agent-tool check) or write to GitHub (the live adapter tests) run locally on request. A later item can move them to a protected workflow that never runs for pull requests from forks.
- **TD-11. Hum's labels are prefixed `hum:`** (`hum:in-progress`, `hum:in-review`, `hum:blocked`, `hum:needs-you`, `hum:discovered`), so they never clash with a project's own labels.

## Order

```
M1-1 Packaging ─▶ M1-2 Formats ─▶ M1-3 Adapter contract ─▶ M1-4 GitHub adapter
```

The items run one after another. Each one needs what the previous one created, and M1 is built by hand rather than by Hum.

## M1-1: Packaging, CLI skeleton and CI

```yaml
id: M1-1
type: build
depends_on: []
footprint:
  areas: [packaging, cli, ci, release, docs]
  paths:
    - .claude-plugin/
    - plugin/
    - src/cli/
    - src/doctor/
    - src/semver.ts
    - src/version.ts
    - tools/
    - test/packaging/
    - test/tools/
    - package.json
    - tsconfig.json
    - biome.json
    - .github/workflows/
    - CONTRIBUTING.md
    - AGENTS.md
```

Creates the repository layout, the plugin folder that installs into all three tools, the CLI skeleton and its build, CI and the release workflow. It ships one real skill, `doctor`, which proves the whole chain: tool → skill → bundled CLI.

**Acceptance criteria**

- **AC-1.** `npm run build` produces `plugin/scripts/hum.js`: one file, runnable with `node`, with no dependencies to install. It is ignored by git on `main`.
- **AC-2.** `hum --version` prints the version from `plugin/package.json`. `hum --help` lists the commands. Unknown commands exit with a non-zero code and a short hint.
- **AC-3.** `hum doctor` reports:
  - the Node.js version, failing below the minimum;
  - which of Claude Code, Codex CLI and OpenCode are installed, with their versions;
  - the installed Hum version against the latest release, with the exact update command for each tool when it is out of date.

  It works offline and says when it can't reach GitHub.
- **AC-4.** The `doctor` skill runs `hum doctor` through the relative path in TD-4 and shows its report. It loads as `/hum:doctor` in Claude Code, `$hum:doctor` in Codex and `hum-doctor` in OpenCode.
- **AC-5.** A working copy loads in each tool without a release, using the commands in CONTRIBUTING.md: `claude --plugin-dir ./plugin`, a local Codex marketplace in a temporary Codex home, and an `opencode.json` pointing at `plugin/` in a scratch folder outside the repository. An `opencode.json` inside the repository would load the working copy for every contributor, so the forbidden-folders check refuses one.
- **AC-6.** CI on every pull request runs typecheck, lint, unit tests, build, the package-contents check and the forbidden-folders check. All pass.
- **AC-7.** The release workflow, started by hand, builds the plugin, sets the version, commits it to `release` and tags it. Publishing to npm needs approval in a protected GitHub environment (OQ-3). `main` always carries the version `0.0.0-dev`; real versions exist only on `release`, so no release ever commits to `main`.
- **AC-8.** CONTRIBUTING.md and AGENTS.md describe the layout (TD-1), where skills go and where they must never go, how to load a working copy in each tool, and how to run each kind of test.

**Tests**

- Unit: `hum doctor`'s version comparison, tool detection and offline behaviour, with tool lookup and network calls replaced by fakes.
- Unit: the CLI's argument handling, help and exit codes.
- Unit: the OpenCode entry file, called with a fake `ctx`, registers exactly the skills in `plugin/skills/` (with the `hum-` prefix) and the agents in `plugin/agents/`.
- Skill lint, run as a test over every `plugin/skills/*/SKILL.md`:
  - frontmatter has `name` and `description`, and `name` matches the folder;
  - every CLI path resolves to `plugin/scripts/hum.js`;
  - no `${CLAUDE_PLUGIN_ROOT}` and no `!` shell injection;
  - any skill that runs a command declares `allowed-tools`.
- Package contents: `npm pack --dry-run --json ./plugin` lists only expected files, and `scripts/hum.js` is included after a build.
- Forbidden folders: the repository contains none of `.claude/skills`, `.agents/`, `.codex/` or `.opencode/`.
- Manifests: both `plugin.json` and `marketplace.json` parse, agree on the plugin name, and the marketplace source is `git-subdir` with ref `release`.
- Agent tools (local only, TD-10): `npm run test:tools` installs the working copy into each installed tool, runs the `doctor` skill headless (`claude -p`, `codex exec … < /dev/null`, `opencode run`) and checks for the CLI's output. A tool that isn't installed is reported as skipped, not passed.

## M1-2: File formats and validation

```yaml
id: M1-2
type: build
depends_on:
  - item: M1-1
    reason: Needs the TypeScript toolchain, the CLI entry point and CI that M1-1 creates.
footprint:
  areas: [model, formats, cli, docs]
  paths:
    - src/model/
    - src/formats/
    - src/cli/validate.ts
    - src/cli/commands.ts
    - tools/build.mjs
    - test/model/
    - test/formats/
    - test/cli/validate.test.ts
    - test/docs/
    - test/packaging/skills-lint.test.ts
    - test/fixtures/
    - docs/formats.md
    - hum/
```

Defines every file Hum reads and writes, with a parser and a validator, and the lifecycle of a work item, including the approval rule from OQ-1.

**Acceptance criteria**

- **AC-1. Spec format:** frontmatter (`key`, `title`, `status`; the feature's name is its folder's, not repeated in the file) and sections whose business rules (`BR-n`), acceptance criteria (`AC-n`) and open questions (`OQ-n`) are parsed with their IDs.
- **AC-2. Plan format:**
  - plan-level shared-file rules (`serial` or `add-only`, each with a reason);
  - technical decisions with IDs;
  - work items, each with ID, type, dependencies with a reason for each, footprint (areas and paths), acceptance criteria with IDs, and tests.
- **AC-3. Item types:** `build` and `spike`. A spike's output is a finding written into the plan or spec, not merged code. **Discovered work** is a candidate record in the control room, defined here, which only enters a plan through a pull request.
- **AC-4. Lifecycle:** `draft → approved → ready → running → in review → accepted`, with `blocked` reachable from `ready`, `running` and `in review`. The model says which states are stored (approved via git, blocked via the control room) and which are derived (ready from dependencies, running from a run record, in review from an open pull request, accepted from a merge). The transition table is part of the model, not scattered through the code.
- **AC-5. Run record and evidence formats:**
  - A run record holds the items, start and end, outcome per item, review cycles and cost, and is stored in the control room.
  - Evidence is the pull-request contract: intent, proof (tests, screenshots), risk, AI disclosure and where reviewers should focus. It is rendered into and parsed back from the pull-request description.
- **AC-6. Project configuration:** `hum/config.yaml` holds:
  - the control room (adapter and repository);
  - extra trusted people;
  - the role → model mapping per tool;
  - whether pull requests include the AI disclosure. Run records name the models either way.

  Roles are a fixed list, for example `strong-reasoning`, `fast-cheap` and `different-family`. A skill declares the role it needs in its frontmatter `metadata`. A function resolves a role to a model for a given tool, and fails clearly when the mapping is missing.
- **AC-7.** `hum validate [path]` checks a spec, a plan, a config file or a whole `hum/` folder. It reports every error with file and line, and exits non-zero on errors. It catches:
  - duplicate IDs;
  - dependencies on unknown items, and dependency cycles;
  - a dependency with no reason;
  - an item with no acceptance criteria;
  - an empty footprint;
  - a shared-file rule with no reason;
  - an unknown item type.
- **AC-8.** The approval rule (OQ-1) is part of the model: a document counts as approved only when its `status: approved` reached the default branch through a pull request merged by a trusted person. A document that says `approved` on a branch, or that was merged by someone untrusted, does not count.
- **AC-9.** This spec and plan are updated to the final format and pass `hum validate` (spec AC-1). CI runs `hum validate hum/`.
- **AC-10.** `docs/formats.md` describes each format with a short example taken from the test fixtures.

**Tests**

- Parser tests on fixtures: one valid fixture project, plus one fixture per validation error in AC-7, each checking the error message and line number.
- Dependency graph: cycle detection, unknown references and topological order, including a diamond-shaped graph.
- Lifecycle: every allowed transition succeeds and every other one is refused; derived states are computed correctly from given facts.
- Evidence: rendering then parsing a pull-request description gives back the same evidence; a description edited by a person still parses, or fails with a clear error.
- Config: role resolution for each tool, a missing mapping, an unknown role.
- Approval: drafted and approved in one merge; `approved` only on a branch; merged by an untrusted account; an approved plan changed by a later merge.
- CLI: `hum validate` exit codes and output on the fixtures and on `hum/`.

## M1-3: Control-room contract, in-memory adapter and trust rules

```yaml
id: M1-3
type: build
depends_on:
  - item: M1-2
    reason: The contract is written in terms of the plan, item, run record and lifecycle types defined in M1-2.
footprint:
  areas: [control-room, trust]
  paths:
    - src/control-room/contract.ts
    - src/control-room/sync.ts
    - src/control-room/memory/
    - src/trust/
    - test/control-room/
```

Defines what every control room must do, a complete in-memory implementation, and the test suite every adapter runs.

**Acceptance criteria**

- **AC-1. The contract covers:**
  - pushing a plan;
  - reading the current state;
  - setting an item's stored status;
  - posting an escalation and reading its answers;
  - posting a run report;
  - filing discovered work;
  - declaring capabilities, for example whether it supports webhooks.
- **AC-2. Every record read from an adapter carries who created it,** and every label and comment carries who applied or wrote it.
- **AC-3. Trust is applied in one place.** A filter sits between adapters and the rest of Hum and drops anything from untrusted people before it reaches state, sync or anything an agent sees (BR-5). The allow-list is the owner and collaborators with write access, plus the people listed in `hum/config.yaml`.
- **AC-4. Sync, written once on top of the contract:**
  - creates what's missing;
  - updates what changed;
  - restores structure changed in the control room and comments why (BR-1, spec AC-4);
  - closes the record of an item removed from the plan as not planned;
  - changes nothing when nothing changed (BR-4).
- **AC-5.** The in-memory adapter implements the whole contract and counts its writes, so tests can prove a second sync made none.
- **AC-6.** The contract test suite is one exported function that takes an adapter factory. It runs against the in-memory adapter in CI.

**Tests**

- The contract suite itself, against the in-memory adapter, covering:
  - first sync creates everything;
  - second sync makes zero writes;
  - a changed item title or acceptance criterion is updated;
  - a dependency removed in the control room is restored with a comment;
  - a removed item is closed as not planned;
  - an escalation and its answer from a trusted person are read back;
  - a run report is posted;
  - discovered work is filed with the `hum:discovered` label.
- Trust cases in the suite (spec AC-3): an issue, a label and a comment from an untrusted account. They don't create work, don't change state, and don't appear in what the trust filter returns. A trusted person's answer in the same thread does.
- Unit: the trust filter with owner, collaborator, configured person and outsider; an outsider who later becomes a collaborator.

## M1-4: GitHub adapter and `hum sync`

```yaml
id: M1-4
type: build
depends_on:
  - item: M1-3
    reason: Implements the contract and must pass the contract suite from M1-3.
footprint:
  areas: [control-room, github, cli]
  paths:
    - src/control-room/github/
    - src/cli/sync.ts
    - src/cli/commands.ts
    - test/control-room/github/
```

The first real control room, and the command that syncs a plan to it. Finishing it finishes M1 (spec AC-2).

**Acceptance criteria**

- **AC-1. Mapping:**
  - a spec is a parent issue and each work item a sub-issue;
  - dependencies are GitHub's "blocked by" links;
  - stored statuses are the `hum:` labels (TD-11);
  - an item's acceptance criteria are a task list in its issue body.

  Hum writes only its own part of the issue body, between hidden markers that also carry the item's ID; the rest of the body is left alone (BR-3).
- **AC-2.** Escalations are a comment plus the `hum:needs-you` label, with the owner assigned. Answers are trusted replies in that issue. Run reports are comments on the spec's parent issue.
- **AC-3.** Trust uses the owner of the repository and GitHub's collaborator permission (write or higher), cached for the length of one sync. Label authors come from the issue's event history.
- **AC-4.** The token comes from `GITHUB_TOKEN`, or from `gh auth token` when that is unset. Hum never prints or stores it.
- **AC-5.** `hum sync [plan]` syncs one plan, or every plan under `hum/`. `--dry-run` lists the changes without making them. The output says what was created, updated, restored and closed. Rate limits are respected and temporary errors retried a few times.
- **AC-6.** The GitHub adapter passes the contract suite against the in-memory GitHub client in CI. It also passes against the public sandbox repository (OQ-2) when these are set in a local `.env`:
  - `HUM_TEST_GITHUB_REPO`, the sandbox's `owner/name`;
  - `HUM_TEST_GITHUB_TOKEN`, a token that can only reach the sandbox.

  The outsider cases also run live when `HUM_TEST_GITHUB_OUTSIDER_TOKEN` is set, a token of an account that is not a collaborator. Without it they are reported as skipped. Every test run marks what it creates with a run ID and closes it at the end.
- **AC-7.** Run by the owner, `hum sync` on this plan creates M1's issues in this repository, and a second run reports no changes (spec AC-2).

**Tests**

- The contract suite against the adapter on the in-memory GitHub client, in CI.
- The same suite against a real throwaway repository, run locally on request (TD-10).
- Unit:
  - building and reading back the marked part of an issue body, leaving text outside the markers untouched;
  - task-list rendering of acceptance criteria;
  - label mapping;
  - permission caching;
  - token lookup order;
  - retry on rate limits and server errors, with a fake clock.
- CLI: `hum sync --dry-run` output on a fixture plan against the in-memory client.
