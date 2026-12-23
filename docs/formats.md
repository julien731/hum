# Hum's file formats

Hum keeps a feature's spec and plan as Markdown files in your repository, next to the code. People write and approve them through pull requests; Hum reads them. A few records live in the control room (GitHub issues, for now) instead.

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

### Limits

An item's run stops by itself rather than going round in circles. Each limit is per item, and each has a default:

| Setting | What it limits | Default |
|---|---|---|
| `limits.local_fix_rounds` | How many times the project's checks may fail again after a fix | 2 |
| `limits.ci_fix_rounds` | How many times CI may fail again after a fix | 2 |
| `limits.review_cycles` | How many times review may send the item back for fixes | 3 |
| `limits.hours` | Run time, not counting the time the item spent blocked | 6 |
| `limits.spend_usd` | What the agent tools report spending, in US dollars | No limit |

When an item reaches a limit, the step that would pass it is refused, the item is recorded as blocked with the limit as the reason, and a question is posted on its record. Once someone the project trusts answers, `hum item start <ID>` shows the answer and the run goes on with that limit granted once more. See [an item's run](item.md).

Hum never estimates a cost: spending is what the tools report, and a tool that reports none counts for nothing. So `limits.spend_usd` only stops a run in a tool that reports its cost.

## Run record

A run is the building of one work item, opened by `hum item start`. Hum stores one record per run in the control room, as JSON, and rewrites that one record as the run moves on. A run without `endedAt` is still going.

For the item it builds, the record holds:

- `outcome`, once there is one: `built`, `blocked` (with a `blockedReason`), `failed` or `skipped`. A blocked item goes on once a trusted person has answered, and the outcome is then cleared.
- `localFixRounds`, `ciFixRounds` and `reviewCycles`: what the item has used of its [limits](#limits).
- `pullRequest`: the number of its pull request, once it has one.
- `steps`: each stretch of work by one agent tool and model, such as building, a review cycle or a QA pass. A step has its name, the `role` it asked for, its `startedAt` and `endedAt`, and the `tool` and `model` that did it. `model` is left out when the tool's hooks didn't report it, and `tool` when the step ran outside an agent tool. `tokens` and `costUsd` are there only when the tool reported them, exactly as it did. Steps are kept whether or not pull requests show the AI disclosure, so results can be compared across models.
- `blocks`: each time the item waited on a person, with `from`, `to` once the wait is over, the `reason`, and the `limit` that was reached when that is why: `local-fix-rounds`, `ci-fix-rounds`, `review-cycles`, `time` or `spending`. Time spent blocked doesn't count against `limits.hours`.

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
          "step": "build",
          "role": "strong-reasoning",
          "tool": "opencode",
          "startedAt": "2026-12-01T10:06:00Z",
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

Evidence is what every item's pull request must show a reviewer. Hum writes it into the pull request's description, people may edit it, and Hum reads it back. It starts with a marker naming the item, followed by these sections:

- **Intent**: what the change does and why.
- **Proof**: tests run and their results, screenshots, logs.
- **Risk**: starts with `**Level:** low`, `medium` or `high`, then any notes.
- **AI disclosure**: which agents and models wrote and reviewed the change. It tells a reviewer what to watch for, for example when models of the same family both wrote and reviewed it, and meets the disclosure rules many projects have. A project can leave it out with `evidence.ai_disclosure: false`.
- **Where to look**: where a reviewer's attention matters most.

Headings match whatever their case, text a person adds inside a section is read with it, and sections Hum doesn't know are ignored, so a person can add screenshots or notes freely.

<!-- example: test/fixtures/evidence.md -->
```markdown
<!-- hum:evidence item=SL-2 -->

## Intent

Lets a cook tick items off the list while shopping. Ticked items stay on the list, crossed out,
until the list is cleared (spec AC-2).

## Proof

- `npm test`: 48 passed, 0 failed.
- End to end: tick, untick and clear on a list built from two recipes.

## Risk

**Level:** low

Touches only the list screen and one new column.
```
