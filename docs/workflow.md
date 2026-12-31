# From an idea to an accepted item

This page goes through Hum once, from an idea to a merged pull request. Each step links to the page that covers it in full. The examples follow a made-up project, a recipe box app, and its feature `shopping-list`, whose work items are `SL-1`, `SL-2` and so on.

You sign off three times: the spec, the plan and the finished item. Each time, merging a pull request is the sign-off. What happens in between is the agents' work, and Hum checks it.

| Step | Who does it | With |
|---|---|---|
| [1. Set the project up](#1-set-the-project-up) | You, once | `hum/config.yaml` |
| [2. Write the spec](#2-write-the-spec) | You and an agent | The `spec` skill |
| [3. Write the plan](#3-write-the-plan) | You and an agent | The `plan` skill |
| [4. Sync](#4-sync) | You | `hum sync` |
| [5. See what is ready](#5-see-what-is-ready) | You | `hum next` |
| [6. Build an item](#6-build-an-item) | An agent | The `build` skill |
| [7. Accept it](#7-accept-it) | You | Your review, and the merge |

## What you need

- Node.js 22 or later.
- One of Claude Code, Codex CLI and OpenCode, with Hum's plugin. Hum has no release yet, so for now the plugin comes from a working copy: see [trying your working copy in each tool](../CONTRIBUTING.md#trying-your-working-copy-in-each-tool).
- A second agent tool, if you want the review to come from another family of models. Codex CLI reviews what Claude Code built, and Claude Code what Codex CLI built. OpenCode reviews its own work, on another provider's model. The reviewing tool needs to be installed and logged in, and doesn't need the plugin. See [who reviews](review.md#who-reviews).
- A repository on GitHub that your checkout's `origin` names, and a token of an account that can write to it: `GITHUB_TOKEN`, or the GitHub CLI's after `gh auth login`. See [setting it up](github.md#setting-it-up) for what a fine-grained token needs.

`hum` on this page is Hum's command-line tool, which ships inside the plugin as `scripts/hum.js`. The skills run it for you. To run it yourself from a working copy:

```sh
node <working copy>/plugin/scripts/hum.js doctor
```

`hum doctor` checks Node.js, the agent tools and Hum itself, and says how to fix what is wrong. Run every other command from your project's root.

In Codex CLI, trust Hum's hooks once, with `/hooks` in an interactive session. The other two tools need nothing. See [hooks](item.md#hooks).

## 1. Set the project up

Hum's settings are one file, `hum/config.yaml`. Every section is optional, but nothing can be synced or built until `control_room` names the control room, which is where Hum keeps the work items, their status and its questions for you:

```yaml
control_room:
  adapter: github
  repository: example-org/recipe-box
roles:
  strong-reasoning:
    claude-code: opus
    codex: gpt-5.5
  different-family:
    claude-code: opus
    codex: gpt-5.5
checks:
  commands:
    - name: Tests
      run: npm test
    - name: Lint
      run: npm run lint
review:
  sensitive_paths: ["src/auth/", "db/migrations/"]
limits:
  hours: 4
  spend_usd: 20
```

- **Roles.** A skill names the kind of model it needs, never a model, and `roles` gives the model each tool uses for it. Hum reads them when it starts a run itself: the final review runs on the reviewing tool's `different-family` model, and the QA pass on the building tool's `strong-reasoning` model. A session you start runs on the model you chose, and the item's run record names it. Give a model to each tool you have, for both roles.
- **Checks.** The commands that say whether the project is sound, such as its tests and its linter. An item can't be pushed on a commit they haven't passed. Hum adds two checks of its own: one fails when a test was deleted, skipped or weakened, the other when a comment cites a work item, an acceptance criterion or a pull request. See [checks](formats.md#checks).
- **Review.** Which tool reviews what each tool built, which paths the reviewer isn't handed, and which paths always get a full review. Without `sensitive_paths`, Hum uses a list of its own that covers authentication, payments, migrations and secrets. The QA pass is on unless `qa.enabled` is `false`. See [review and QA](formats.md#review-and-qa).
- **Limits.** How far one item's run may go before it stops and asks you: fix rounds after the checks or CI fail, review cycles, hours and dollars. Each has a default except spending, which has no limit unless you set one. See [limits](formats.md#limits).

[The formats](formats.md#project-configuration) list every setting, with `trust.allow` for the people Hum listens to besides the repository's owner and its collaborators with write access.

**Commit the file to the default branch before anything else.** Hum only uses the settings the default branch holds, and refuses to read the control room while the file on your disk differs from that copy. The same goes for every later change to it.

```sh
hum validate   # checks hum/config.yaml, and later the specs and plans
```

## 2. Write the spec

In an agent tool, ask for the `spec` skill with your idea:

| | |
|---|---|
| Claude Code | `/hum:spec a shopping list built from the recipes of the week` |
| Codex CLI | `$hum:spec a shopping list built from the recipes of the week` |
| OpenCode | "Use the hum-spec skill for a shopping list built from the recipes of the week" |

The agent reads what the project already says, asks you what it can't know, and writes `hum/specs/shopping-list/spec.md`: the problem, the scope, the business rules, the acceptance criteria and the open questions. "I don't know" is a good answer to any of its questions: it becomes an open question instead of a guess that gets built.

Read the spec. When it says what you want, have its `status` set to `approved` and merge it into the default branch through a pull request. **The merge is the approval**: the word alone approves nothing, and neither does a push without a pull request. See [writing a spec and a plan](planning.md) and [approval](planning.md#approval).

## 3. Write the plan

Ask for the `plan` skill with the feature's name:

| | |
|---|---|
| Claude Code | `/hum:plan shopping-list` |
| Codex CLI | `$hum:plan shopping-list` |
| OpenCode | "Use the hum-plan skill for shopping-list" |

The agent reads the spec and the code, and writes `plan.md` next to the spec: the technical decisions, the work items with their dependencies, the files each one is likely to touch, their acceptance criteria and their tests, and the rules for the files several items change.

This is the document to read most closely, since a wrong decision in it is repeated in every item. Look for items that are each one capability you can verify in one pull request, for few items that wait on each other, and for footprints that look right, because Hum uses them to say what can be built at the same time. See [what to look for](planning.md#the-plan).

Approve it the way you approved the spec: `status: approved`, merged through a pull request. The spec has to be approved first.

## 4. Sync

```sh
hum sync --dry-run   # lists the changes without making them
hum sync             # makes them
```

`hum sync` writes the approved plans into the control room: one issue for the feature, one sub-issue for each work item with its acceptance criteria as a task list, and the dependencies between them. The plan in git stays the source of truth. Sync makes the issues match it, never the other way round, and running it again changes nothing. See [syncing a plan](github.md#syncing-a-plan).

Run it again after each change to a plan is merged, and after an item's pull request is merged, which is when it closes the item's issue.

## 5. See what is ready

```sh
hum next
```

```text
3 items in 1 approved plan: 1 running.

Ready now
  SL-3  Spike on unit conversion (unblocks 0 items; areas: units)

Safe to run together
  SL-3

Waiting on you
  Answer OQ-2 in hum/specs/shopping-list/spec.md: Do we convert between units, such as grams and ounces?

Blocked
  SL-2  Tick items off
        waits on SL-1: its pull request isn't merged
```

Hum works the answer out each time, from the approved plans, the pull requests and the control room. Nobody updates a status by hand. "Waiting on you" is your list: the pull requests to review, the questions to answer. In an agent tool, the `next` skill runs the same command. See [what comes next](next.md).

## 6. Build an item

Ask for the `build` skill with the ID of an item that is ready:

| | |
|---|---|
| Claude Code | `/hum:build SL-1` |
| Codex CLI | `$hum:build SL-1` |
| OpenCode | "Use the hum-build skill on SL-1" |

The agent takes the item from there to a pull request you can accept. On the way it runs these steps, and each refuses to run before the one it depends on has passed:

| Step | What it does |
|---|---|
| `hum item start SL-1` | Puts the checkout on the branch `hum/SL-1` and prints the brief: the item as the approved plan states it |
| `hum item check SL-1` | Runs the project's checks and Hum's two |
| `hum item push SL-1` | Pushes, opens the draft pull request with the evidence for each acceptance criterion, and waits for CI |
| `hum item review SL-1` | Has another agent read the change against each criterion |
| `hum item qa SL-1` | Has another agent run the result against each criterion |
| `hum item ready SL-1` | Marks the pull request ready for review, once all of the above passed on the commit it holds |

See [building an item](build.md), [an item's run](item.md) and [the final review and the QA pass](review.md).

Two things can stop a run before the end. Both show under "Waiting on you" in `hum next`, and on the item's issue with the `hum:needs-you` label:

- **The agent has a question** it can't settle from the plan. It posts the question on the item's issue and stops.
- **The run reached a limit**, such as its review cycles or its hours. Hum refuses the next step and asks you whether to go on.

Answer by replying on the issue, then ask for the `build` skill on the same item: it shows your answer to the agent and carries on. Nothing about a run is kept on your machine, so it can carry on in another clone or in another agent tool. See [stopping to ask](item.md#stopping-to-ask).

`hum budget SL-1` says what the item has used against its limits.

## 7. Accept it

The pull request is yours from here. Its description holds the evidence: what proves each acceptance criterion, where the build left the plan and why, what the review and the QA pass said, and where to look first. See [evidence](build.md#evidence).

- **Merge it** to accept the item. Hum never merges. The next `hum sync` closes the item's issue, and the items that waited on it show as ready in `hum next`.
- **Ask for a change** on the pull request, then ask for the `build` skill on the item again. The new commit goes through its checks, its review and its QA pass again before it comes back to you. See [handing over to a person](review.md#handing-over-to-a-person).

If a defect shows up after the merge, file it against the item:

```sh
hum report defect --item SL-1 --title "<title>" --description "<what is wrong>"
```

`hum metrics` then says what each item took and what happened after it was handed over: the time spent building and in review, the cost the tools reported, the commits pushed after the hand-over, the reverts and the defects. See [measurements](measurements.md).
