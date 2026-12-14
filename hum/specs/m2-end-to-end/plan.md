---
status: approved
shared_files:
  - path: package.json
    rule: serial
    reason: Items add scripts, and the lockfile can't be merged by hand.
  - path: src/cli/commands.ts
    rule: add-only
    reason: The command registry. Each item adds its own command; combine both sides on conflict.
  - path: src/formats/config.ts
    rule: add-only
    reason: Each item adds its own section of hum/config.yaml.
  - path: src/model/records.ts
    rule: serial
    reason: Several items extend the run record, and each builds on the fields the one before added.
  - path: src/control-room/contract.ts
    rule: serial
    reason: One contract. Every addition also changes both adapters and the contract suite.
  - path: src/control-room/github/client.ts
    rule: add-only
    reason: Each item adds the calls it needs from GitHub, to the interface and to both implementations.
  - path: src/cli/item.ts
    rule: add-only
    reason: Each item adds its own steps of an item's run.
  - path: docs/formats.md
    rule: serial
    reason: Items change the same sections, the run record and the project configuration above all.
  - path: test/packaging/
    rule: add-only
    reason: Each item lists the files it adds to the plugin and the rules its skills must follow.
  - path: test/tools/run.mjs
    rule: add-only
    reason: Each item adds the run of its own skill in every agent tool.
  - path: CONTRIBUTING.md
    rule: add-only
    reason: Each item documents its own part in its own section.
  - path: AGENTS.md
    rule: add-only
    reason: Same as CONTRIBUTING.md.
---

# M2 plan: one work item end to end, and `next`

This plan builds [the M2 spec](spec.md). It holds the technical decisions every item shares, then the nine work items.

## Technical decisions

These apply to every item. Changing one means changing this plan through a pull request first.

- **TD-1. One step opens a project.** A single function in `src/project/` does what `hum sync` does today before it syncs: it finds `hum/`, reads and validates `hum/config.yaml`, opens the code host and the control room, and checks that Hum runs as a trusted account. Every command that reads the control room goes through it, and a test fails if one doesn't. It is where the settings check of BR-1 lives. The default-branch copy is read from the repository the checkout's `origin` remote names, never from the repository the file on disk names: otherwise an edited file could choose what it is compared with.
- **TD-2. The code host is not the control room.** Pull requests, the files they change, their checks and their merges are read and written through a small `CodeHost` interface in `src/code-host/`, with a GitHub implementation on the existing `GitHubClient` and one held in memory for the tests. The control-room contract stays about records. A later control room can then keep GitHub as its code host. What the code host reads passes the trust rules too: a pull request is an item's only when a trusted person opened it and its description carries the item's evidence marker.
- **TD-3. An item's state comes from facts.** `src/model/lifecycle.ts` already works a state out from facts; M2 supplies real ones. A dependency is satisfied when its pull request is merged (spec OQ-6). A draft pull request means the item is still `running`: machines are working on it. Marking it ready for review makes it `in-review`, which means it waits on a person.
- **TD-4. When two footprints collide.** Paths are compared when both items list them: two items collide when a path of one is, or contains, a path of the other. When either lists no path, areas are compared instead. A path under an `add-only` shared-file rule never collides. A path under a `serial` rule always does. For an item whose pull request is open, the files the pull request changed replace the predicted paths.
- **TD-5. Ranking, and holds.** Items are ranked by how many items they unblock, directly or not, then by the plan's order. The "safe to run together" group is filled in that order, each item joining unless it collides with one already in; Hum doesn't search for the largest possible group. A `hum:hold` label applied by a trusted person keeps an item, or every item of a feature, out of "ready". Priorities between features wait for M3's queue labels.
- **TD-6. The scripted steps are `hum item` commands.** Starting and resuming, running the project's checks, pushing and waiting for CI, starting the review and the QA pass, marking the pull request ready, and blocking. Each one reads the item's state, does its part, records it, and prints what the agent needs next, ending with the budget line. A command refuses when what it depends on hasn't passed for the current commit, which is how the order that matters is enforced: in code, not in a prompt. Skills describe the goal and what "done" means, and name the commands.
- **TD-7. Where an item's state lives.** In git (the branch `hum/<item ID>`), in the pull request (the evidence, and one comment per review cycle) and in the control room (the run record, the status label, questions and answers). Nothing is stored on the machine. A small cache under `.git/hum/` holds the limits and the start time so that a hook can answer without the network; deleting it loses nothing. In M2 a run holds one item. The run record becomes one comment per run that the adapter edits in place, instead of a new comment at every step, so a feature's issue doesn't fill up; this changes the contract's `postRunReport` from "post again" to "replace".
- **TD-8. What the run record gains.** For each step of an item: when it started and ended, the role, tool and model that did it, and the tokens and cost the tool reported. For the item: local and CI fix rounds, the findings of each review cycle (raised, fixed, contested, and how many were minor), the verdict on each criterion from the review and from the QA pass, whether the review came from another family, the lines changed after the review filter, and any limit that was reached. The `zod` schema stays the single definition.
- **TD-9. Limits.** Set under `limits` in `hum/config.yaml`. Defaults: 2 local fix rounds, 3 review cycles, 2 CI fix rounds, 6 hours of run time not counting time spent blocked, and no spending limit until a project sets one. The time and spending defaults are guesses, to be corrected from the trial's numbers. Spending counts only what the tools report.
- **TD-10. The budget and the clock, twice.** `hum budget` prints time, rounds, cycles and spend against the limits, and the same line ends every `hum item` command's output. A hook in each tool shows that line without being asked and refuses tool calls once a limit is reached, except calls to `hum` itself, so the agent can still stop cleanly. All three hooks call one `hum hook` command, so the logic is written once. A hook does nothing in a session that isn't on an item's branch. How each tool declares a hook, and what it can do, is M2-2's finding.
- **TD-11. Review and QA run headless, through one launcher.** `src/agents/` runs a prompt in a named agent tool with a named model, without write access, and returns the result, the time taken and what the tool reported of tokens and cost. The reviewer's and the checker's instructions are the `review` and `qa` skills; the launcher passes their text as the prompt, so the second tool needs no Hum installed. `review.reviewer` in `hum/config.yaml` says which tool reviews what each tool built (by default Codex CLI reviews Claude Code, Claude Code reviews Codex CLI, and OpenCode reviews itself with another provider's model), and the model is the reviewer tool's `different-family` role. When that tool or that mapping is missing, the review runs in the builder's tool with the `strong-reasoning` model and is recorded as not independent. Hum ships no subagent definitions: with review and QA headless, no step needs one, so there is no per-tool subagent format to maintain.
- **TD-12. What a review reads, and where its result goes.**
  - The filter drops lockfiles, generated files (including those `.gitattributes` marks `linguist-generated`), snapshots and vendored code, plus the project's own `review.ignore` patterns. The same filter defines "changed lines" for the measurements.
  - Depth is worked out by code: full when the filtered diff is larger than `review.full_above` lines or touches a path matching `review.sensitive_paths` (the defaults cover authentication, payments, migrations and secrets), light otherwise.
  - Each finding is major or minor (spec BR-5). Minor findings are listed in the evidence and counted, and don't fail the result. The reviewer marks as minor what costs a later reader time without misleading them: a comment that repeats the code, tells the story of the change or repeats a reason said elsewhere, a name that could be clearer. A comment that contradicts the code misleads, so it is major.
  - The review happens while the pull request is a draft. Each cycle's verdicts and findings are posted as one comment on the draft, with a hidden marker Hum reads back, and counted in the run record. A person is asked to look only once the review and the QA pass are clean, or a limit was reached.
- **TD-13. The guard on tests is code.** It compares the branch with its base and reports test files deleted, test cases removed or newly skipped, and changed tests with fewer assertions. `hum item check` fails on any of these that the pull request's evidence doesn't explain, and the final review rules on each explanation. Which files are tests is set under `checks` in `hum/config.yaml`, with defaults for common layouts.
- **TD-14. Lean skills, checked by the skill lint.** A `SKILL.md` holds the goal, the reasons and what "done" means. The lint refuses instructions in capitals and prompted self-checks. Extra structure lives in `references/` inside the skill's folder (`plan-template.md`, `step-list.md`, `reasoning.md`). `structure` in `hum/config.yaml` lists which of them a role, tool and model get; `hum item start` names those files in its output, and names none without a matching entry.
- **TD-15. Reports and labels.** The discovered-work record gains a `kind`: a follow-up (as in M1), a problem with Hum itself (`hum:problem`), or a defect found in an accepted item (`hum:defect`, naming the item). New labels: `hum:hold`, `hum:problem`, `hum:defect`.
- **TD-16. Tests.** As in M1, CI never calls a model and never writes to GitHub: the launcher, the code host and the control room have in-memory versions. Skills are tried locally with `npm run test:tools`, on a made-up project (`test/fixtures/trial-project/`) pushed to the public sandbox repository M1 set up, each run in its own namespace and cleaned up afterwards. The trial project's code follows the comment rule of TD-18, since agents copy the comment density they find. The pairing trial (`npm run test:pairings`) is local too.
- **TD-17. No new dependency is expected.** Git is called as a child process and GitHub through `@octokit/rest`. An item that finds it needs another library asks the owner first.
- **TD-18. Comments (spec BR-19).** The rule is in the `build` skill's main text, with one before/after example: comment only what the code can't say, once, in the present tense; cite no work item, acceptance criterion or pull request; cite a business rule or technical decision only as `<spec key>/BR-<n>` or `<spec key>/TD-<n>`; don't tell the story of the change or describe future work. A model given the rule writes far fewer of these comments, but not none, so `hum item check` also holds the rule in code, in `src/checks/`, next to the guard on tests:
  - It fails on comment lines the item added that cite one of the project's item IDs, an acceptance criterion (`AC-<n>`), a pull request (`#<n>` or a pull-request URL), a path under `hum/specs/`, or a bare `BR-<n>`, `TD-<n>` or `OQ-<n>`. Hum knows the project's IDs from its plans, so the match is exact.
  - Comment lines are recognised by file extension. Files of a kind it doesn't know are skipped, and lines the item didn't add are left alone.
  - As with the guard on tests, a line the evidence explains passes, and the final review rules on the explanation. `checks.comments: false` in `hum/config.yaml` turns the check off for a project whose own conventions differ.
  - What a pattern can't catch is the final review's: a comment that repeats the code or contradicts it, the story of the change, a reason said in several places. These are minor findings, except a contradiction, which is major (TD-12).

## Order

```
M2-1 Settings ─▶ M2-3 next ─▶ M2-4 Item runs ─▶ M2-5 Build ─▶ M2-6 Review and QA ─▶ M2-8 Measurements ─▶ M2-9 Trial and release
M2-2 Spike ──────────────────▶ M2-4, M2-6
M2-7 Spec and plan skills ───────────────────────────────────────────────────────────────────────────────▶ M2-9
```

M2-1, M2-2 and M2-7 can start together. M2 is still built by hand, as M1 was: Hum has no release to build it with. Once `build` exists, later items may be run through the working copy to try it, but nothing here depends on that.

## M2-1: Settings come from the default branch

```yaml
id: M2-1
type: build
depends_on: []
footprint:
  areas: [project, cli, docs]
  paths:
    - src/project/
    - src/cli/sync.ts
    - test/project/
    - test/cli/sync.test.ts
    - docs/formats.md
    - docs/github.md
    - CONTRIBUTING.md
    - AGENTS.md
```

The agreed first task. It lands before any step lets an agent read the control room.

**Acceptance criteria**

- **AC-1.** One function opens a project for every command that reads the control room (TD-1). `hum sync` uses it, and behaves as before on a project whose settings match.
- **AC-2.** It refuses when `hum/config.yaml` on disk differs from the copy on the default branch. The whole file is compared, line endings aside, as for a plan. The message is the same as for a plan, `hum/config.yaml differs from the version on <branch>`, followed by what to do: commit the settings to the default branch first.
- **AC-3.** Being on the default branch is enough. A file pushed there without a pull request is accepted, so first-time setup is "commit the settings to the default branch, then sync".
- **AC-4.** A file that exists on disk but not on the default branch is refused as not being there yet. A file that exists on the default branch but not on disk is refused as differing. With no file on either side there is nothing to compare, and a command that needs a control room says none is set up, as today.
- **AC-5.** The refusal comes before anything else: no record, label, comment or permission is read from the control room, and nothing is written. This holds for a dry run.
- **AC-6.** The copy is read from the repository that `origin` names. A checkout with no `origin` on GitHub is refused with a message that says so.
- **AC-7.** A test fails if a command under `src/cli/` opens a control room without going through this function.
- **AC-8.** `docs/formats.md` (project configuration) and `docs/github.md` state the rule and the first-time setup. CONTRIBUTING.md and AGENTS.md name the shared step.

**Tests**

- Unit, against the in-memory GitHub:
  - the file matches;
  - `trust.allow` gained a name on disk;
  - only a comment or a blank line changed;
  - the file isn't on the default branch yet;
  - the file was deleted on disk;
  - line endings differ only;
  - the project sits in a subfolder of its repository;
  - `origin` is missing or isn't on GitHub;
  - the file on disk names another repository than `origin`.
- CLI: `hum sync` and `hum sync --dry-run` refuse a differing file, and the in-memory GitHub counts no read of issues, labels, comments or permissions.
- The guard of AC-7, with a fixture command that opens a control room directly.
- M1's sync tests still pass through the new function.

## M2-2: How each agent tool runs a hook and a headless step

```yaml
id: M2-2
type: spike
depends_on: []
footprint:
  areas: [agent-tools]
  paths:
    - hum/specs/m2-end-to-end/plan.md
```

A spike, like M1's packaging spike. TD-10 and TD-11 rest on what each tool can do today, and two of the three changed their plugin and hook mechanics recently. Its prototypes are thrown away; its finding is written into this plan.

**Acceptance criteria**

- **AC-1. Hooks.** For Claude Code, Codex CLI and OpenCode, with the version tested, the finding says whether a hook shipped inside `plugin/` can show text to the agent when a session starts and at each turn, and can refuse a tool call with a message the agent sees. It says how each is declared so that the other two tools still load the same folder.
- **AC-2. Who is asking.** It says how a command or a hook running inside a session learns which tool it is in, which model the session uses, and an ID for the session.
- **AC-3. Headless runs.** For each tool it gives the command that runs a prompt in a folder with a chosen model, with and without write access; what the tool reports at the end (result, time, tokens, cost) in a form a program can read; and how a failure and a time limit show. For OpenCode this is tried with a model served through OpenRouter.
- **AC-4.** The finding lands as a pull request on this plan that confirms or corrects TD-10 and TD-11, and adjusts the acceptance criteria of M2-4 and M2-6 where a tool can't do what they assume. Where a tool can't refuse a tool call, the finding says what Hum does in that tool instead.

**Tests**

- None are kept. The finding lists the exact commands that were run and what each printed, so anyone can repeat them.

## M2-3: `next`

```yaml
id: M2-3
type: build
depends_on:
  - item: M2-1
    reason: Reads the control room and the code host through the step that opens a project.
footprint:
  areas: [scheduler, code-host, cli, skills]
  paths:
    - src/code-host/
    - src/scheduler/
    - src/model/lifecycle.ts
    - src/control-room/sync.ts
    - src/control-room/github/
    - src/cli/next.ts
    - src/cli/commands.ts
    - plugin/skills/next/
    - test/code-host/
    - test/scheduler/
    - test/cli/next.test.ts
    - test/packaging/
    - test/tools/run.mjs
    - docs/next.md
```

The scheduler, and the read-only command and skill that show its answer. M2-4 uses the same scheduler to decide whether an item may start.

**Acceptance criteria**

- **AC-1. The code host (TD-2).** It lists pull requests with their author, their state (draft, ready, merged or closed), their description, the files they change, when they were opened, marked ready and merged, and who merged them. The GitHub implementation and the in-memory one pass the same tests. A pull request counts as an item's only when a trusted person opened it and its description carries that item's evidence marker; any other is left out and counted.
- **AC-2. States from facts (TD-3).** For every item of every approved plan, Hum works out the state from the plan's approval, the pull requests of its dependencies, the run records, its own pull request and a trusted `hum:blocked` label.
- **AC-3. `hum next` prints four groups:**
  - ready now, each item with how many items it unblocks and its areas;
  - safe to run together, built as TD-4 and TD-5 say, with a note on any item that is in it thanks to a shared-file rule;
  - waiting on you, ranked by how much each unblocks: pull requests to review and merge, questions to answer, and the unanswered open questions of specs whose plans are approved;
  - blocked, each with its reason: a dependency that isn't merged, a block recorded in the control room, a hold and who set it, or a collision with running work on a named path or area.
- **AC-4.** Only approved plans count, by the same rule as `hum sync`. Plans left out are named, with the reason.
- **AC-5.** `hum next` changes nothing: no write reaches the control room or the code host. `--json` prints the same answer for programs.
- **AC-6.** A `hum:hold` label from a trusted person keeps an item, or a whole feature, out of "ready" (TD-5). The same label from anyone else changes nothing.
- **AC-7.** `hum sync` closes as completed the record of an item whose pull request is merged, and its feature's record once every item is. `hum next` no longer lists them.
- **AC-8.** The `next` skill runs `hum next` and shows its answer as printed. It is the first skill written to TD-14, and the skill lint gains TD-14's rules.

**Tests**

- Scheduler, on fixture plans:
  - a diamond of dependencies;
  - two features whose items collide on a path, and on an area;
  - an `add-only` rule that lets two items run together and a `serial` rule that doesn't;
  - an open pull request whose changed files replace the predicted paths;
  - ranking by what an item unblocks, then by plan order;
  - a hold on an item and on a feature.
- Trust: a pull request from an outsider that carries an item's marker, an outsider's `hum:hold` and `hum:blocked` labels. None changes the answer.
- States: every state reached from code-host and control-room facts, including a draft pull request that stays `running`.
- CLI: the output of `hum next` and `hum next --json` on a fixture project, with zero writes counted.
- Sync: an item's record is closed once its pull request is merged, and a second sync changes nothing.
- Skill lint: a fixture skill with an instruction in capitals, and one with a prompted self-check, are refused.
- Agent tools (local): the `next` skill in each installed tool.

## M2-4: An item's run, its limits, its budget and its clock

```yaml
id: M2-4
type: build
depends_on:
  - item: M2-3
    reason: An item starts only when the scheduler says it is ready, and its state is read through the code host.
  - item: M2-2
    reason: The hooks are built the way the spike found each tool can run them.
footprint:
  areas: [runs, limits, hooks, control-room, cli]
  paths:
    - src/runs/
    - src/model/records.ts
    - src/formats/config.ts
    - src/control-room/contract.ts
    - src/control-room/memory/
    - src/control-room/github/
    - src/cli/item.ts
    - src/cli/budget.ts
    - src/cli/hook.ts
    - src/cli/report.ts
    - src/cli/commands.ts
    - plugin/hooks/
    - plugin/.claude-plugin/plugin.json
    - plugin/opencode/server.js
    - test/runs/
    - test/control-room/
    - test/cli/
    - test/packaging/
    - test/fixtures/records/
    - docs/formats.md
    - docs/github.md
```

The part of an item's run that needs no agent: starting, resuming, counting, stopping and asking. M2-5 and M2-6 add their steps on top of it.

**Acceptance criteria**

- **AC-1. Starting.** `hum item start <ID>` refuses an item that isn't ready, and says why. Otherwise it opens the item's run, shows the item as in progress in the control room, and prints the brief: the item's title, acceptance criteria and tests from the approved plan on the default branch, the reasons of its dependencies, the shared-file rules that touch its footprint, what "done" means, the limits, and any extra structure the settings give this role, tool and model (TD-14).
- **AC-2. Resuming.** Run again for an item already started, in any clone or any tool, it prints where the item stands instead: the steps done, the findings still open, and the trusted answers to its questions. Nothing it prints comes from the conversation or from a local file.
- **AC-3. The run record (TD-8)** holds each step's times, role, tool and model, the tokens and cost a tool reported, and the item's counts. It is one comment per run, replaced as the run moves on (TD-7). `docs/formats.md` and the record fixtures follow.
- **AC-4. Limits (TD-9)** are read from `hum/config.yaml`, with defaults. Hum's code counts rounds, cycles, time and reported spending. At a limit, the step that would pass it is refused, the item is recorded as blocked with the reason, and a question is posted for a person.
- **AC-5. Stopping to ask.** `hum item block <ID>` records a reason and posts a question. After a trusted answer, `hum item start <ID>` shows the answer, clears the block and the `hum:needs-you` label, and the run carries on. An answer from anyone else is never shown.
- **AC-6. `hum budget`** prints the time used and left, the rounds and cycles used and left, and the spending when a tool reported it. The same line ends the output of every `hum item` command.
- **AC-7. Hooks (TD-10).** In each tool, on an item's branch with a run under way, a hook shows the budget line when the session starts and at each turn, and refuses tool calls once a limit is reached, except calls to `hum`. It reads only the cache under `.git/hum/`, never the network. In any other session it does nothing and prints nothing. Where M2-2 found that a tool can't do one of these, this criterion follows that finding.
- **AC-8. Reports (TD-15).** `hum report` files a follow-up, a problem with Hum itself or a defect in an accepted item, as a record a trusted person can then dismiss or plan.
- **AC-9. The contract** gains what these need: replacing a run's report, marking criteria as verified, closing a question once it is answered, the kinds of report, and reading a hold. Both adapters pass the contract suite with the new cases.
- **AC-10.** `docs/formats.md` describes `limits`, the extended run record and the kinds of report. `docs/github.md` describes the new labels and the single run comment.

**Tests**

- Unit:
  - starting a ready item, and refusing one that is blocked, held, unapproved or waiting on a dependency;
  - resuming from control-room and code-host state alone, with the local cache deleted;
  - each limit reached in turn, with a fake clock;
  - time spent blocked not counting towards the time limit;
  - a trusted answer resuming the run, and an outsider's answer ignored;
  - the budget line with and without reported spending.
- Contract suite, for both adapters: a run's report replaced and not duplicated, criteria marked as verified and kept through a sync, a question closed, each kind of report, a hold read with who set it.
- Hooks: `hum hook` on the event each tool sends (as M2-2 recorded them), on an item's branch, off one, at a limit, and for a call to `hum` at a limit.
- Packaging: the plugin still loads in each tool with the hooks declared, and the package-contents check lists the new files.
- Agent tools (local): in each tool, a session on an item's branch shows the budget line, and one at its limit is refused a tool call.

## M2-5: Build one item

```yaml
id: M2-5
type: build
depends_on:
  - item: M2-4
    reason: The build's steps are added to the item run that M2-4 creates, and are counted against its limits.
footprint:
  areas: [build, checks, evidence, skills]
  paths:
    - plugin/skills/build/
    - src/checks/
    - src/runs/
    - src/code-host/
    - src/control-room/github/
    - src/formats/evidence.ts
    - src/formats/config.ts
    - src/cli/item.ts
    - test/checks/
    - test/runs/
    - test/formats/
    - test/fixtures/trial-project/
    - test/packaging/
    - test/tools/run.mjs
    - docs/formats.md
    - docs/build.md
```

The `build` skill, and the scripted steps that take an item from a branch to a draft pull request with passing checks. The review that completes it is M2-6.

**Acceptance criteria**

- **AC-1. The `build` skill** follows TD-14. It gives the goal (the item's acceptance criteria met, with evidence), the reasons, what "done" means (spec BR-3) and the `hum item` commands that exist. It doesn't prescribe an order of work and never requires delegation. It states the comment rule of TD-18, with one before/after example. The agent gets the item from `hum item start`, never from an issue or a comment.
- **AC-2. `hum item check`** runs the commands the project lists under `checks` in `hum/config.yaml` (lint, types, tests), then the guard on tests and the comment check. It prints what failed. A failing run after a fix counts as a local fix round.
- **AC-3. The guard on tests (TD-13)** fails the check for a deleted test file, a removed or newly skipped test, or a changed test with fewer assertions, unless the evidence explains it.
- **AC-4. `hum item push`** refuses until the checks have passed on the current commit. It pushes the branch `hum/<item ID>`, opens the item's draft pull request or updates it, waits for CI, and prints the failures. A failing CI run after a fix counts as a CI fix round. A project with no CI is told so, and the step passes.
- **AC-5. The evidence** is M1's format, written into the draft's description: the marker, the intent, proof for each acceptance criterion, the risk, the AI disclosure when the project keeps it, and where to look. It gains a **Deviations** section (spec BR-16). Hum's code fills in what it knows: checks run and their results, the pairing that built the item, and the changes that are always shown (spec BR-15) under Risk: a new dependency, a migration, a path matching `review.sensitive_paths`.
- **AC-6.** The skill tells the agent to file what it finds outside the item, and problems with Hum itself, with `hum report`.
- **AC-7. Extra structure.** The skill's `references/` hold a plan template, a list of steps and a reasoning prompt. `hum item start` names them only for a role, tool and model that `structure` in `hum/config.yaml` lists (TD-14).
- **AC-8.** In each installed tool, the skill takes the trial project's item (TD-16) from "ready" to a draft pull request with passing checks. A build stopped after its first push is resumed in another tool and reaches the same point.
- **AC-9.** `docs/build.md` explains building an item to a person. `docs/formats.md` describes `checks`, `structure`, the evidence's new section, and how a business rule or technical decision is cited from outside its spec (`<spec key>/BR-<n>`).
- **AC-10. The comment check (TD-18)** fails the check for a comment line the item added that cites an item ID of the project, an acceptance criterion, a pull request, a path under `hum/specs/`, or a bare `BR-<n>`, `TD-<n>` or `OQ-<n>`, unless the evidence explains it. It allows a qualified `<spec key>/BR-<n>`, ignores lines the item didn't add and text outside comments, and is off when `checks.comments` is `false`.

**Tests**

- Unit:
  - check commands run in order, with their failures reported and fix rounds counted;
  - the guard on a deleted test file, a removed test, a newly skipped test and fewer assertions, each with and without an explanation, in two common test layouts;
  - the comment check on each kind of citation in an added comment, in three languages, with and without an explanation; the same text in a string, in an unchanged line and in a file of an unknown kind ignored; a qualified citation allowed; the setting turning it off;
  - the evidence rendered and read back with the new section, and with a person's edits;
  - a new dependency, a migration and a sensitive path each named under Risk;
  - `push` refused on a commit whose checks haven't passed;
  - CI passing, failing then passing, and absent, against the in-memory code host.
- Skill lint on `build`, and on its reference files being outside `SKILL.md`.
- The brief names the extra files for a listed pairing and none for another.
- Agent tools (local): AC-8, on the sandbox repository.

## M2-6: The final review and the QA pass

```yaml
id: M2-6
type: build
depends_on:
  - item: M2-5
    reason: Reviews the draft pull request that M2-5 opens, and completes its evidence.
  - item: M2-2
    reason: The launcher is built on what the spike found about each tool's headless mode.
footprint:
  areas: [review, agents, skills]
  paths:
    - plugin/skills/review/
    - plugin/skills/qa/
    - plugin/skills/build/
    - src/agents/
    - src/review/
    - src/runs/
    - src/model/records.ts
    - src/formats/config.ts
    - src/code-host/
    - src/cli/item.ts
    - test/agents/
    - test/review/
    - test/runs/
    - test/packaging/
    - test/tools/run.mjs
    - docs/formats.md
    - docs/review.md
```

The review that makes an item ready for a person, and the QA pass that runs next to it until spec OQ-2 is decided.

**Acceptance criteria**

- **AC-1. The launcher (TD-11)** runs a prompt headless in a named tool with a named model, without write access and within a time limit, and returns the result, the time taken and the tokens and cost the tool reported. An in-memory version stands in for it in CI.
- **AC-2. Choosing the reviewer.** The tool comes from `review.reviewer` and the model from that tool's `different-family` role, with TD-11's defaults. When the tool isn't installed or has no model for the role, the review runs in the builder's tool on its `strong-reasoning` model, and the run record, the evidence and the command's output say the review was not independent.
- **AC-3. What the reviewer gets:** the item's text from the approved plan, the filtered diff (TD-12), a read-only checkout, and the depth, light or full, with what each means. It never gets a comment, an issue or a pull-request description written by an untrusted person.
- **AC-4. What the reviewer returns:** for each acceptance criterion, a verdict (passes, fails or can't tell) with its evidence; its ruling on each explanation the guard on tests asked for; findings, each with a file, a line, why it matters and whether it is major or minor (TD-12); and the strict result, which is "passes" only when every criterion passes and no major finding is open. Minor findings are listed in the evidence and don't fail it. The result is checked against a schema. A malformed one is asked for once more, then the step fails without counting a review cycle.
- **AC-5. `hum item review`** refuses until CI has passed on the current commit. It posts the result as one comment on the draft pull request (TD-12) and counts a review cycle. The builder fixes each finding or contests it with a reason, which is recorded. The next cycle is a new headless run that is told which findings were contested. The third cycle that doesn't pass blocks the item and asks a person.
- **AC-6. The QA pass.** `hum item qa` starts a second headless run, in the builder's tool on its `strong-reasoning` model, that exercises the result against each acceptance criterion by running it, where the review reads the change. Its verdicts are recorded next to the review's, and any criterion the two disagree on is listed under "Where to look" in the evidence. A setting turns the pass off, so the decision of spec OQ-2 needs no code change.
- **AC-7. `hum item ready`** refuses unless the checks, CI, the review and the QA pass have all passed on the pull request's current commit. It writes the verdicts into the evidence, marks the verified criteria on the item's record, marks the pull request ready for review and shows the item as in review. From there a person reviews and merges.
- **AC-8. The `review` and `qa` skills** hold the reviewer's and the checker's instructions (TD-14), and the reviewer's include the comments of TD-18, so a person can also run either by hand in any tool. The `build` skill's "done" now includes them.
- **AC-9. The run record** holds, for each cycle, the reviewer's role, tool and model, whether it was independent, the findings raised, fixed and contested, the verdicts of both passes, and their time and cost (TD-8).
- **AC-10.** `docs/review.md` explains the review, its depth, the fallback and the QA pass. `docs/formats.md` describes the `review` settings.

**Tests**

- Unit:
  - the filter on lockfiles, generated files, snapshots, vendored code and a project's own patterns;
  - the depth for a small diff, a large one and a small one on a sensitive path;
  - the reviewer chosen for each builder tool, with the second tool present, absent, and present without a model for the role;
  - a result that passes, one with a failing criterion, one with an open major finding, one with only minor findings (passes, and they are listed), a malformed one twice in a row;
  - three cycles ending in a block and a question;
  - a contested finding passed on to the next cycle;
  - `ready` refused when the head commit is newer than the review, and when QA failed;
  - the two passes disagreeing on a criterion.
- The launcher's command line for each tool, as M2-2 recorded it, with the tool itself replaced by a fake.
- Trust: an outsider's comment on the pull request never reaches the reviewer's prompt.
- Skill lint on `review` and `qa`.
- Agent tools (local): the trial project's item, built in one tool, is reviewed by another family, and falls back with the second tool hidden.

## M2-7: The `spec` and `plan` skills

```yaml
id: M2-7
type: build
depends_on: []
footprint:
  areas: [planning, skills, cli]
  paths:
    - plugin/skills/spec/
    - plugin/skills/plan/
    - src/planning/
    - src/cli/shared-files.ts
    - src/cli/commands.ts
    - test/planning/
    - test/cli/shared-files.test.ts
    - test/packaging/
    - test/tools/run.mjs
    - docs/planning.md
```

The two skills a person starts from, and the command that suggests shared-file rules. It needs nothing from the other items, so it can be built at any time before the trial.

**Acceptance criteria**

- **AC-1. The `spec` skill** works with a person from an idea to `hum/specs/<feature>/spec.md`: the problem, who it is for, the scope, business rules, acceptance criteria and open questions. What nobody knows yet becomes an open question, not a guess. It also changes an existing spec, for example to record the answer to an open question. The result passes `hum validate`, and the skill says that merging it with `status: approved` is the approval.
- **AC-2. The `plan` skill** works from an approved spec to `plan.md`: the technical decisions, and work items sized by what a reviewer can verify (PRINCIPLES.md, rule 1), each with its dependencies and their reasons, its footprint, its acceptance criteria and its tests. An open question that blocks an item becomes a spike. Reasoning that spans several files goes into a technical decision, so the code can cite it as `<spec key>/TD-<n>` instead of repeating it in comments. It prefers a plan with fewer steps in sequence. For a spec that isn't approved, it says the plan can be drafted but not approved yet.
- **AC-3. `hum shared-files`** reads the git history and lists the files changed most often and by the most separate pieces of work, each with a suggested rule (`add-only` when its changes were nearly all additions, `serial` otherwise) and the numbers behind it. It changes nothing. The `plan` skill offers these to the person, who decides.
- **AC-4.** Both skills follow TD-14. Their extra structure (a template for each document, a list of steps) is in `references/`.
- **AC-5.** In each installed tool, each skill produces a document that passes `hum validate` from a made-up idea.
- **AC-6.** `docs/planning.md` explains writing a spec and a plan to a person, and how each is approved.

**Tests**

- Unit, on fixture repositories built in the test: a file every piece of work appends to, a file changed in order, a file changed once, a lockfile and a generated file (both left out), and a history too short to say anything.
- CLI: the output of `hum shared-files` on those repositories, and no change to the working tree.
- Skill lint on `spec` and `plan`.
- Agent tools (local): AC-5.

## M2-8: Measurements and the pairing trial

```yaml
id: M2-8
type: build
depends_on:
  - item: M2-6
    reason: Measures runs that went through build, review and QA, and the trial runs all three.
footprint:
  areas: [metrics, trial, cli, docs]
  paths:
    - src/metrics/
    - src/cli/metrics.ts
    - src/cli/commands.ts
    - test/metrics/
    - test/pairings/
    - test/fixtures/trial-project/
    - package.json
    - docs/measurements.md
```

The numbers of spec BR-11, and the first experiment they make possible.

**Acceptance criteria**

- **AC-1. `hum metrics`** prints, for each item of a feature: the time spent building, in machine review and in a person's review (from ready to merged), review cycles, local and CI fix rounds, findings per 1,000 changed lines (major and minor apart), comment lines added per 1,000 changed lines, time blocked and why, and cost. It reads the trusted run records and the code host, and changes nothing. `--json` prints the same for programs.
- **AC-2. Per pairing.** The same figures are grouped by the tool and model that built, and by the tool and model that reviewed.
- **AC-3. Stability.** For each item and each pairing: reverts (the item's merge was reverted on the default branch), rework (commits pushed after the pull request was marked ready, and changes a person requested) and defects found after the merge (`hum:defect` reports that name the item).
- **AC-4.** Nothing is estimated. A cost no tool reported shows as "not measured", and a figure that rests on fewer than three items says so.
- **AC-5. The pairing trial.** `npm run test:pairings`, local only, has each listed pairing build the trial project's item end to end through its tool's headless mode, once without and once with the extra structure, and prints their `hum metrics` rows and strict review results side by side. The default list is Claude in Claude Code and GLM in OpenCode through OpenRouter (spec OQ-4). A pairing that isn't set up is reported as skipped, never as passed.
- **AC-6.** Run by the owner, the trial's results for both pairings are written into `docs/measurements.md` with the date and the versions of the tools and models, followed by the finding: which pairing needs the extra structure, and the `structure` setting that follows from it (spec AC-11).
- **AC-7.** `docs/measurements.md` also says what each figure means and where it comes from.

**Tests**

- Unit, on fixture run records and an in-memory code host:
  - every figure of AC-1 for an item that passed first time, one that took three review cycles, and one that was blocked and resumed;
  - comment lines counted on the filtered diff, in two languages;
  - grouping by pairing with two builders and two reviewers;
  - a reverted merge, commits after ready, and a defect report naming an item;
  - cost missing for some steps, and for all of them;
  - records from an untrusted account left out.
- CLI: the output of `hum metrics` and `hum metrics --json` on a fixture project, with zero writes counted.
- The trial script with the agent tools replaced by fakes: both pairings, both variants, and a pairing that isn't set up.

## M2-9: The trial on a real project, the QA decision and the first release

```yaml
id: M2-9
type: build
depends_on:
  - item: M2-7
    reason: The trial starts from a spec and a plan written with the skills M2-7 adds.
  - item: M2-8
    reason: The trial is judged on the measurements M2-8 reports.
footprint:
  areas: [docs, release]
  paths:
    - README.md
    - docs/
    - hum/README.md
    - hum/specs/m2-end-to-end/spec.md
    - AGENTS.md
```

What closes M2. Most of it is done by the owner, with Hum's working copy and then with the release workflow M1 built. It waits on spec OQ-9: the feature the trial runs on.

**Acceptance criteria**

- **AC-1.** `docs/workflow.md` takes a person from an idea to an accepted item: setting up `hum/config.yaml` (roles, checks, limits, review), writing a spec and a plan, syncing, `next`, building, and accepting. The README links to it.
- **AC-2.** Run by the owner from a working copy: one feature of a real project outside this repository is specified, planned and synced, and every one of its items is built, reviewed, verified and merged with Hum's steps (spec AC-12). `hum metrics` gives every figure of spec BR-11 for each of them.
- **AC-3.** Every problem the trial finds in Hum is fixed through a pull request in this repository, or filed, before the release.
- **AC-4.** The QA decision is made by the rule of spec OQ-2 and written into the spec, with the number of items it rests on and nothing else about the project (spec BR-18). If QA is dropped, the setting that runs it is off by default from the release on.
- **AC-5.** The first release is cut with the Release workflow: the `release` branch, a tag, a GitHub release and the npm package. Claude Code, Codex CLI and OpenCode each install Hum from it, and `hum doctor` reports it up to date.
- **AC-6.** The README's notice says what state Hum is in after this release. `hum/README.md` and AGENTS.md point at the next milestone.

**Tests**

- `hum validate` on the trial project's spec and plan, in that project.
- Every check of `npm run check` on the commit that is released, and M1's package-contents check on the released folder.
- `npm run test:tools` against Hum as installed from the release, not from the working copy.
