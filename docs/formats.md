# Hum's file formats

Hum keeps a feature's spec and plan as Markdown files in your repository, next to the code. People write and approve them through pull requests, [with an agent's help](planning.md); Hum reads them. A few records live in the control room (GitHub issues, for now) instead.

| What | Where | Written by |
|---|---|---|
| [Spec](#spec) | `hum/specs/<feature>/spec.md` | People, with an agent's help |
| [Plan](#plan) | `hum/specs/<feature>/plan.md` | People, with an agent's help |
| [Project configuration](#project-configuration) | `hum/config.yaml` | People |
| [Run record](#run-record) | The control room | Hum |
| [Reports](#reports) | The control room | Hum's agents, and people |
| [Evidence](#evidence) | Each pull request's description | Hum, then people |

Run `hum validate` to check the files in `hum/`, or `hum validate <path>` for one file or folder. It lists every problem with its file and line, and exits with code 1 if there is any.

Every example below is copied from Hum's test fixtures, and a test checks that they still match.

## Spec

A spec says what a feature must do and why, without saying how.

A feature's name is the name of its folder, in lowercase words joined by hyphens: `hum/specs/shopping-list/`. Run records and the control room refer to the feature by it. The spec and the plan don't repeat it, so renaming the folder renames the feature.

The spec's frontmatter holds:

- `key`: 1 to 10 uppercase letters or digits. Every work item's ID starts with it (`SL-1`, `SL-2`), so items from different features never share an ID in the control room, while staying short enough for dependencies, issue titles and branch names.
- `title`.
- `status`: `draft` or `approved`. See [Approval](#approval).

Business rules (`BR-n`), acceptance criteria (`AC-n`) and open questions (`OQ-n`) are list items whose ID is in bold at the start, optionally followed by a short title. A spec needs at least one acceptance criterion. An open question counts as answered once its text starts with "Answered".

These IDs are numbered inside one spec, and a plan's technical decisions (`TD-n`) inside one plan, so `BR-2` alone names a different rule in every feature. Outside its own spec and plan, a rule, a decision or a question is cited with the spec's key in front: `SL/BR-2`, `SL/TD-1`, `SL/OQ-2`. That is the only way code comments cite one: see [the comment check](#checks).

<!-- example: test/fixtures/valid/hum/specs/shopping-list/spec.md -->
```markdown
---
key: SL
title: Shopping list from recipes
status: approved
---
```

<!-- example: test/fixtures/valid/hum/specs/shopping-list/spec.md -->
```markdown
- **BR-1. Quantities add up.** The same ingredient from two recipes appears once, with the quantities added when their units match.
- **BR-2. The list belongs to one person.** Nobody else sees or edits it.

## Acceptance criteria

- **AC-1.** Choosing recipes builds a list with every ingredient they need.
- **AC-2.** Ticking an item keeps it on the list, crossed out, until the list is cleared.

## Open questions

- **OQ-1. Can a list be shared with a household?** Answered: not in this feature.
- **OQ-2. Do we convert between units, such as grams and ounces?**
```

## Plan

A plan says how the spec next to it will be built: the decisions made once for every item, and the work items themselves. Its frontmatter holds:

- `status`: `draft` or `approved`. A plan can only be approved once its spec is.
- `shared_files` (optional): files that several items are likely to touch, each with a rule and a reason.
  - `serial`: items that touch the file run one after another, because the order of changes matters.
  - `add-only`: items only add to the file, so they can run at the same time and conflicts keep both sides.

<!-- example: test/fixtures/valid/hum/specs/shopping-list/plan.md -->
```markdown
---
status: approved
shared_files:
  - path: src/i18n/en.json
    rule: add-only
    reason: Every screen adds its own strings.
  - path: db/migrations/
    rule: serial
    reason: Migrations run in order.
---
```

Technical decisions (`TD-n`) are list items like the spec's entries, outside any work item.

### Work items

Each work item is a `##` heading with its ID and title, followed by:

1. a `yaml` code block with:
   - `id`: the same ID as the heading, starting with the spec's key;
   - `type`: `build` for a change a user would recognise, delivered as one pull request, or `spike` for a throwaway prototype that answers an open question. A spike's output is a finding written into the plan or the spec, not code to merge;
   - `depends_on` (optional): the items that must be accepted first, each with a reason;
   - `footprint`: the `areas` and `paths` the item is expected to touch. At least one of them must be listed.
2. an **Acceptance criteria** list, with IDs. They start again at `AC-1` in every item.
3. a **Tests** list.

<!-- example: test/fixtures/valid/hum/specs/shopping-list/plan.md -->
````markdown
## SL-2: Tick items off

```yaml
id: SL-2
type: build
depends_on:
  - item: SL-1
    reason: Needs the list that SL-1 creates.
footprint:
  areas: [lists]
```

**Acceptance criteria**

- **AC-1.** Ticking an item crosses it out and keeps it on the list.
- **AC-2.** Clearing the list removes ticked items.

**Tests**

- End to end: tick, untick and clear.
````

`hum validate` reports, among other problems:

- an ID used twice: an item, a criterion within an item, a rule, a decision or a question;
- a dependency on an item the plan doesn't have, a dependency with no reason, and a dependency cycle;
- an item with no acceptance criteria, no tests, an empty footprint or an unknown type;
- a shared file with no reason;
- an item whose ID doesn't start with the spec's key.
- a heading that looks like a work item but isn't written as `## <ID>: <title>`, which would otherwise drop the item.

### Lifecycle of a work item

| State | Comes from |
|---|---|
| `draft` | The plan's status is `draft` |
| `approved` | The plan was approved (stored in git) |
| `ready` | Every dependency is accepted: its pull request is merged |
| `running` | A run record shows the item in progress, or its pull request is a draft |
| `in-review` | The item's pull request is marked ready for review |
| `blocked` | The control room records a reason (stored there): a question the item's run asked, a [limit](#limits) it reached, or a block a person set by hand |
| `accepted` | The item's pull request is merged |

Only `approved` and `blocked` are stored; Hum works out the others from facts that git, GitHub and the run records already hold. An item moves `draft → approved → ready → running → in-review → accepted`. It can become `blocked` from `ready`, `running` or `in-review`, and goes back to one of them once unblocked. An approved item returns to `draft` if its plan does.

### Approval

A spec or plan counts as approved only when `status: approved` reached the default branch through a pull request merged by a trusted person. Merging is the approval, so a spec is usually drafted and approved in the same pull request. A document that says `approved` only on a branch, or that was last merged by someone untrusted or pushed without a pull request, isn't approved. Every later change to it is a new approval decision, made by whoever merges that change.

## Project configuration

`hum/config.yaml` is optional, and so is each of its sections.

**Hum only uses the settings on the default branch.** They decide whose issues, comments and labels Hum reads, so a change made on a branch, or by an agent during a run, must not take effect before someone with write access has put it on the default branch. Before a command reads the control room, Hum compares the whole file with the copy on the default branch of the repository the checkout's `origin` remote names, line endings aside, and refuses when they differ, when the file isn't there yet, or when the checkout has no `origin` on GitHub. It never compares with the repository the file itself names. Being on the default branch is enough, with or without a pull request, so setting a project up is: write the file, commit it to the default branch, then run `hum sync`.

- `control_room`: where Hum keeps its records. `adapter` picks the control room, and the other fields are that adapter's own settings, since each one locates its records differently. For now the only adapter is `github`, whose one setting is `repository`, as `owner/name`.
- `trust.allow`: people trusted on top of the repository owner and the collaborators with write access.
- `roles`: the model each agent tool uses for a role. Skills name the kind of model they need, never a model, so a project can change models in one place. The roles are `strong-reasoning`, `fast-cheap` and `different-family`; the tools are `claude-code`, `codex` and `opencode`. A step fails with a clear message when its role has no model for the tool it runs in.
- `evidence.ai_disclosure`: whether pull requests include the [AI disclosure](#evidence). It's on unless set to `false`. Run records name the models either way.
- `checks`: the commands that check the project, which files are its tests, and whether Hum checks the comments an item adds. See [Checks](#checks).
- `structure`: which sessions get extra structure on top of a skill's main text. See [Extra structure](#extra-structure).
- `review`: which agent tool reviews what each tool built, what the reviewer isn't handed, and when a review is a full one. See [Review and QA](#review-and-qa).
- `review.sensitive_paths`: the paths whose changes a pull request always names for its reviewer, and that call for a full review, as [patterns](#path-patterns). Without it, Hum uses a list of its own that covers authentication, payments, migrations and secrets. See [Evidence](#evidence).
- `qa`: whether the QA pass runs, and for how long. See [Review and QA](#review-and-qa).
- `limits`: how far one item's run may go before it stops and asks a person. See [Limits](#limits).

<!-- example: test/fixtures/valid/hum/config.yaml -->
```yaml
control_room:
  adapter: github
  repository: example-org/recipe-box
trust:
  allow: [sam-cook]
roles:
  strong-reasoning:
    claude-code: opus
    codex: gpt-5.5
    opencode: anthropic/claude-opus-5-5
  fast-cheap:
    claude-code: haiku
    codex: gpt-5.5-mini
  different-family:
    claude-code: opus
    codex: gpt-5.5
    opencode: openai/gpt-5.5
checks:
  commands:
    - name: Tests
      run: npm test
    - name: Lint
      run: npm run lint
  tests: ["src/**/*.test.ts", "e2e/**"]
structure:
  - role: strong-reasoning
    tool: opencode
    model: ollama/qwen3-coder:30b
    files: [plan-template, step-list]
review:
  sensitive_paths: ["src/auth/", "src/payments/", "db/migrations/"]
  reviewer:
    opencode: codex
  ignore: ["docs/api/**"]
  full_above: 300
qa:
  timeout_minutes: 45
limits:
  review_cycles: 2
  hours: 4
  spend_usd: 20
```

A skill declares its role in its frontmatter:

```yaml
metadata:
  hum-role: strong-reasoning
```

### Checks

`hum item check <ID>` runs on the last commit of an item's branch, and `hum item push` refuses a commit it hasn't passed. See [building an item](build.md).

- `checks.commands`: the project's own checks, each with a `name` and the shell command to `run`. They run from the project's root, in the order written, and every one runs even when an earlier one failed. A command passes when it exits with code 0. Names are unique. Without any, only Hum's two checks below run.
- `checks.tests`: which files are tests, as [patterns](#path-patterns). Without it, Hum knows the common layouts: `*.test.*`, `*.spec.*`, `*_test.*`, `*_spec.*`, `test_*.*`, `*Test.*` and `*Tests.*` anywhere, everything under `__tests__/` and `src/test/` anywhere, and everything under `test/`, `tests/` and `spec/` at the project's root.
- `checks.comments`: set it to `false` to turn the comment check off, for a project whose own conventions differ.

**The guard on tests** compares the test files of the branch with the default branch. It fails for a test file that was deleted, a test that is gone or newly skipped, and a test left with fewer assertions. It reads tests by their shape in JavaScript and TypeScript, Python, Go, Ruby, Java, Kotlin and Rust; in another language it only sees a deleted file. A test that moved to another file isn't gone, as long as it isn't skipped there and keeps its assertions. A test that sits in a suite skipped as a whole counts as skipped, so one moved into such a suite is newly skipped. When a deleted file's tests all moved, the assertions it held outside any test are still reported, unless another test file gained as many. A test file renamed to a path that isn't a test file, or that Hum can't read tests in, counts as deleted. A test or a suite newly marked to run alone is reported too, in a new test file as well, since the others stop running, and with some runners those of every file: `.only`, `fit` and `fdescribe` in JavaScript and TypeScript, and `fit`, `fdescribe` and the like in Ruby. Text in a string is never read as a test, a skip or an assertion; only a test's name is. An assertion counts for the test whose body holds it, and one written after that body counts as outside any test. Tests of the same name in one file are compared one by one, in the order written, when there are as many as before. A test that stays skipped is reported when its skip depended on a condition and is now written differently, as from `skipIf(false)` to `skipIf(true)`.

**The comment check** reads the comment lines the branch added, and fails for one that cites:

- a work item of the project, such as `SL-2`;
- an acceptance criterion, such as `AC-3`;
- a pull request, as `#41` or as a link;
- a path under `hum/specs/`;
- a rule, a decision or a question without its spec's key: `BR-2`, `TD-7`, `OQ-1`.

`SL/BR-2` passes. Text outside comments, lines the branch didn't add, and files of a kind Hum doesn't know are left alone. Comments are recognised by the file's extension.

Either check lets a finding stand when the item's evidence explains it: an entry under [Deviations](#evidence) that names the file and what was found there. For the guard on tests, the entry repeats what the finding has in quotes or backticks, in quotes or backticks: the test's name, or a skip as it is written. For the comment check, it names what the comment cites. An entry speaks only for what it names, so one about a test doesn't explain another test of the same file, and a deleted test file only needs its path. The final review rules on the reason.

#### Path patterns

`checks.tests`, `review.sensitive_paths` and `review.ignore` take patterns written from the project's root, with `/` between folders. `*` matches inside one folder, `**` across folders, `?` one character, and a pattern that ends in `/` takes everything in that folder. Test patterns and `review.ignore` mind upper and lower case; sensitive paths don't.

### Review and QA

`hum item review <ID>` and `hum item qa <ID>` each start an agent tool with nobody in the session. See [the final review and the QA pass](review.md).

- `review.reviewer`: by the tool that built an item, the tool that reviews it. Without it, Codex CLI reviews what Claude Code built, Claude Code reviews what Codex CLI built, and OpenCode reviews what it built itself, on another provider's model. An entry changes the answer for the one tool it names. The reviewer's model is the one that tool has for the `different-family` role, under `roles`. When that tool isn't installed, or has no model for the role, the review runs on a `strong-reasoning` model, in the builder's tool when it can, and [says it was not independent](review.md#when-the-review-isnt-independent).
- `review.ignore`: paths the reviewer isn't handed, as [patterns](#path-patterns), on top of the ones Hum leaves out by itself: lockfiles, snapshots, vendored code, generated files, and whatever the project's `.gitattributes` marks `linguist-generated` or `linguist-vendored`. Lines changed in these files don't count towards the size of the change either. A file Hum takes for one of these by its name is handed to the reviewer after all when `.gitattributes` unmarks it, with `-linguist-generated` or `linguist-vendored=false`.
- `review.full_above`: a change of more lines than this, added and removed, in the files the reviewer is handed, gets a full review. 400 unless set. A change to a path under `review.sensitive_paths` gets one whatever its size.
- `review.timeout_minutes`: how long one review may take before Hum stops it. 20 unless set.
- `qa.enabled`: set it to `false` to turn the QA pass off. `hum item ready` then doesn't ask for one. It is on unless set.
- `qa.timeout_minutes`: how long one QA pass may take before Hum stops it. 30 unless set.

Neither run gets more than the run time the item has left.

### Extra structure

A skill's main text gives the goal and what "done" means, and leaves the order of work to the agent. Some models do better with more: a template to fill, a list of steps, a way to reason a problem through. A skill keeps these in its `references/` folder, and `structure` says which sessions are pointed at them. Each entry names a `role`, a `tool`, optionally a `model`, and the `files`: any of `plan-template`, `step-list` and `reasoning`. Without `model`, the entry holds for every model of the tool.

`hum item start` names the files in the brief of a session whose role, tool and model match an entry, and names none otherwise. The model is the one the session's hooks reported.

The `spec` and `plan` skills start without a `hum` command, so the agent reads `structure` itself, for the role `strong-reasoning`. In these two skills, `plan-template` stands for the template of the document being written, and `reasoning` for nothing. See [writing a spec and a plan](planning.md#extra-structure).

### Limits

An item's run stops by itself rather than going round in circles. Each limit is per item, and each has a default:

| Setting | What it limits | Default |
|---|---|---|
| `limits.local_fix_rounds` | How many times the project's checks may fail again after a fix | 2 |
| `limits.ci_fix_rounds` | How many times CI may fail again after a fix | 2 |
| `limits.review_cycles` | How many times the final review may run and give a result. The cycle that doesn't pass with none left stops the item | 3 |
| `limits.hours` | Run time, not counting the time the item spent blocked | 6 |
| `limits.spend_usd` | What the agent tools report spending, in US dollars | No limit |

When an item reaches a limit, the step that would pass it is refused, the item is recorded as blocked with the limit as the reason, and a question is posted on its record. Once someone the project trusts answers, `hum item start <ID>` shows the answer and the run goes on with that limit granted once more. See [an item's run](item.md).

Hum never estimates a cost: spending is what the tools report, and a tool that reports none counts for nothing. So `limits.spend_usd` only stops a run in a tool that reports its cost.

## Run record

A run is the building of one work item, opened by `hum item start`. Hum stores one record per run in the control room, as JSON, and rewrites that one record as the run moves on. A run without `endedAt` is still going.

For the item it builds, the record holds:

- `outcome`, once there is one: `built`, `blocked` (with a `blockedReason`), `failed` or `skipped`. A blocked item goes on once a trusted person has answered, and the outcome is then cleared.
- `localFixRounds`, `ciFixRounds` and `reviewCycles`: what the item has used of its [limits](#limits). A review cycle is counted once the review has given a result, whether it passes or not.
- `pullRequest`: the number of its pull request, once it has one.
- `checks`: the last run of `hum item check`: the `commit` it ran on, when (`at`), and each check's `name` with whether it `passed`. `hum item push` pushes a commit only when every check passed on it.
- `ci`: what CI last answered and for which `commit`: `passing`, `failing`, or `absent` for a project without CI. It is kept so that one failure isn't counted as two fix rounds. Where CI stands is asked of the code host each time.
- `reviews`: each cycle of [the final review](review.md), oldest first: the `commit` it read, when (`at`), the reviewer's `role`, `tool` and `model`, its `result` (`passes` or `fails`), its `depth` (`light` or `full`), whether it was `independent`, the `changedLines` it was handed, the `commentLines` among the lines they add ([how they are counted](measurements.md#what-each-figure-means)), and its verdict for each criterion: `passes`, `fails` or `cant-tell`. `findings` counts the `major` and the `minor` ones it raised, and the major ones the builder `fixed`, which is known once the next cycle has run. `contested` holds each major finding the builder answered with a reason instead of a fix. The findings themselves, and the evidence of each verdict, are in the comment the cycle left on the pull request.
- `qaPasses`: each [QA pass](review.md#the-qa-pass) that gave a result, oldest first: the `commit` it ran on, when (`at`), the checker's `role`, `tool` and `model`, its `result`, and its verdict for each criterion with a line of `evidence`. The pass that goes with a review cycle is the one on the same commit.
- `steps`: each stretch of work by one agent tool and model: building, a review cycle or a QA pass. The time, the tokens and the cost of a review or a QA pass are on its step. A step has its name, the `role` it asked for, its `startedAt` and `endedAt`, and the `tool` and `model` that did it. `model` is left out when the tool's hooks didn't report it, and `tool` when the step ran outside an agent tool. `tokens` and `costUsd` are there only when the tool reported them, exactly as it did. A review or a QA pass that failed or was stopped is a step too, since what it spent counts. Steps are kept whether or not pull requests show the AI disclosure, so results can be compared across models.
- `blocks`: each time the item waited on a person, with `from`, `to` once the wait is over, the `reason`, and the `limit` that was reached when that is why: `local-fix-rounds`, `ci-fix-rounds`, `review-cycles`, `time` or `spending`. Time spent blocked doesn't count against `limits.hours`.
- `endedAt`, on the item: when `hum item ready` handed it to a person. Its clock stops there. If the run goes on after that, the wait becomes one of its `blocks`.

<!-- example: test/fixtures/records/run.json -->
```json
{
  "id": "SL-2-20261201T094100Z",
  "plan": "shopping-list",
  "startedAt": "2026-12-01T09:41:00Z",
  "items": [
    {
      "item": "SL-2",
      "outcome": "blocked",
      "startedAt": "2026-12-01T09:41:00Z",
      "localFixRounds": 2,
      "ciFixRounds": 0,
      "reviewCycles": 1,
      "pullRequest": 14,
      "blockedReason": "It reached its limit of 2 local fix rounds.",
      "checks": {
        "commit": "3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c",
        "at": "2026-12-01T10:12:00Z",
        "results": [
          { "name": "Tests", "passed": false },
          { "name": "Lint", "passed": true },
          { "name": "The guard on tests", "passed": true },
          { "name": "The comment check", "passed": true }
        ]
      },
      "ci": {
        "commit": "9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d",
        "at": "2026-12-01T10:01:00Z",
        "result": "passing"
      },
      "reviews": [
        {
          "commit": "9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d",
          "at": "2026-12-01T10:06:00Z",
          "role": "different-family",
          "tool": "codex",
          "model": "gpt-5.5",
          "result": "fails",
          "depth": "full",
          "independent": true,
          "changedLines": 86,
          "commentLines": 7,
          "verdicts": [{ "criterion": "AC-1", "verdict": "passes" }, { "criterion": "AC-2", "verdict": "fails" }],
          "findings": { "major": 2, "minor": 1, "fixed": 0 },
          "contested": [
            {
              "finding": "F2",
              "reason": "The plan keeps a ticked item until the list is cleared, so there is nothing to untick after a clear."
            }
          ]
        }
      ],
      "qaPasses": [
        {
          "commit": "9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d",
          "at": "2026-12-01T10:09:00Z",
          "role": "strong-reasoning",
          "tool": "claude-code",
          "model": "opus",
          "result": "fails",
          "verdicts": [
            {
              "criterion": "AC-1",
              "verdict": "passes",
              "evidence": "Ran the tests of `src/lists/tick.test.ts`: a ticked item stays on the list, crossed out."
            },
            {
              "criterion": "AC-2",
              "verdict": "fails",
              "evidence": "Cleared a list with one ticked item and one unticked: both were removed."
            }
          ]
        }
      ],
      "steps": [
        {
          "step": "build",
          "role": "strong-reasoning",
          "tool": "claude-code",
          "model": "claude-opus-5-5",
          "startedAt": "2026-12-01T09:41:00Z",
          "endedAt": "2026-12-01T10:02:00Z"
        },
        {
          "step": "review",
          "role": "different-family",
          "tool": "codex",
          "model": "gpt-5.5",
          "startedAt": "2026-12-01T10:02:00Z",
          "endedAt": "2026-12-01T10:06:00Z",
          "tokens": {
            "input": 38790,
            "output": 1139,
            "cacheRead": 25744
          }
        },
        {
          "step": "qa",
          "role": "strong-reasoning",
          "tool": "claude-code",
          "model": "opus",
          "startedAt": "2026-12-01T10:06:00Z",
          "endedAt": "2026-12-01T10:09:00Z",
          "tokens": {
            "input": 5120,
            "output": 2210,
            "cacheRead": 48200,
            "cacheWrite": 9100
          },
          "costUsd": 0.42
        },
        {
          "step": "build",
          "role": "strong-reasoning",
          "tool": "opencode",
          "startedAt": "2026-12-01T10:09:00Z",
          "endedAt": "2026-12-01T10:12:00Z",
          "tokens": {
            "input": 1364,
            "output": 131
          },
          "costUsd": 0.31
        }
      ],
      "blocks": [
        {
          "from": "2026-12-01T10:12:00Z",
          "reason": "It reached its limit of 2 local fix rounds.",
          "limit": "local-fix-rounds"
        }
      ]
    }
  ]
}
```

## Reports

`hum report` files what an agent, or a person, comes across outside an item's own work. Each report is a record of its own in the control room, and has a `kind`:

| Kind | What it is |
|---|---|
| `follow-up` | Work outside the item, such as a bug that was already there or a case the plan missed |
| `problem` | A problem with Hum itself, such as a command that fails or guidance that turned out wrong |
| `defect` | A defect in an item that was already accepted. `defectIn` names that item |

`foundIn` is the item whose work uncovered it, when there was one, and `filedBy` the run that filed it, or the account when no run did. A report starts as a `candidate`. It only becomes planned work through a pull request on a plan; the record then says which item it became (`status: planned`, `plannedAs`). A person can also mark it `dismissed`.

<!-- example: test/fixtures/records/discovered-work.json -->
```json
{
  "kind": "follow-up",
  "title": "Clearing an empty list shows an error",
  "description": "Found while building SL-2: clearing a list with no ticked items returns a 500.",
  "foundIn": "SL-2",
  "filedBy": "SL-2-20261201T094100Z",
  "status": "candidate"
}
```

## Evidence

Evidence is what every item's pull request must show a reviewer. It is the pull request's description: `hum item push` writes it, `hum item ready` adds what the review and the QA pass said, people may edit it, and Hum reads it back. It starts with a marker naming the item, followed by these sections:

- **Intent**: what the change does and why.
- **Proof**: starts with `**Commit:**` and the commit the proof is for. Then, for each acceptance criterion by its ID, what shows it is met: tests run and their results, screenshots, logs. It ends with **Checks**, the checks Hum ran on that commit and what each answered.
- **Deviations**: where the work departs from its plan and why, and why a test or a comment that [the checks](#checks) would refuse stands. `None.` when there is nothing to say.
- **Risk**: starts with `**Level:** low`, `medium` or `high`, then any notes. It ends with **Always shown**, the changes a reviewer is shown whatever the level: a new dependency, a migration, and a path under `review.sensitive_paths`. The section is left out when the branch has none.
- **Review**: what [the final review and the QA pass](review.md) said of the commit a person is asked to look at: the cycle the review passed in, its depth, each criterion's verdict from both, and the minor findings, which don't fail the review. It says so when the review was not independent. `hum item ready` writes it.
- **AI disclosure**: which agent tools and models built the change, reviewed it and ran its QA pass. It tells a reviewer what to watch for, and meets the disclosure rules many projects have. A project can leave it out with `evidence.ai_disclosure: false`.
- **Where to look**: where a reviewer's attention matters most. It ends with **Review and QA disagree**, the criteria the two didn't say the same of, when there are any.

The builder writes Intent, Proof, Deviations, Risk and Where to look. Hum writes the commit, **Checks**, **Always shown** and the AI disclosure from what it ran and recorded itself, and writes them again at every push, so an edit to those parts doesn't last. It writes **Review** and **Review and QA disagree** when it hands the pull request to a person, and a later push takes them out: they no longer speak for the commit.

A new dependency is named when a `package.json` lists a package it didn't. For the other files that list dependencies, such as `requirements.txt`, `pyproject.toml`, `go.mod`, `Cargo.toml` or a `Gemfile`, Hum says the file gained lines and may add one.

Headings match whatever their case, text a person adds inside a section is read with it, and sections Hum doesn't know are kept as they are at each push, so a person can add screenshots or notes freely. A description written before the commit and the Deviations section existed is still read.

<!-- example: test/fixtures/evidence.md -->
```markdown
<!-- hum:evidence item=SL-2 -->

## Intent

Lets a cook tick items off the list while shopping. Ticked items stay on the list, crossed out,
until the list is cleared.

## Proof

**Commit:** 3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c

- AC-1: `src/lists/tick.test.ts` ticks and unticks an item, and checks that it stays on the list.
- AC-2: the end-to-end test clears a list built from two recipes, and only the ticked items go.

### Checks

- Tests: passed
- Lint: passed
- The guard on tests: passed
- The comment check: passed

## Deviations

- `src/lists/list.test.ts`: the test "sorts by aisle" is gone. Sorting by aisle left this item when
  the plan was approved, and the code it tested with it.

## Risk

**Level:** low

Touches only the list screen and one new column.

### Always shown

- Migration: `db/migrations/004_ticked.sql`.

## Review

**Commit:** 3f2a1b9c4d5e6f708192a3b4c5d6e7f8091a2b3c

The final review passed in cycle 2, as a full review of 86 changed lines. The QA pass passed.

| Criterion | Review | QA pass |
|---|---|---|
| AC-1 | passes | passes |
| AC-2 | passes | can't tell |

Minor findings, which don't fail the review:

- F1 (minor) `src/lists/clear.ts:12`: The comment repeats what the query under it says.

## AI disclosure

Built by Claude Code with opus (strong-reasoning role). Reviewed by Codex CLI with gpt-5.5 (different-family role). QA pass by Claude Code with opus (strong-reasoning role).

## Where to look

`src/lists/clear.ts`: clearing deletes ticked items only.

### Review and QA disagree

- AC-2: the review says it passes, the QA pass couldn't tell: The end-to-end test needs a browser, and this machine has none.
```
