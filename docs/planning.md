# Writing a spec and a plan

Work in Hum starts from two documents, kept in your repository next to the code. The **spec** says what a feature must do and why. The **plan** says how it will be built, and splits it into work items that agents build one by one. You approve both, by merging them. An agent helps you write them.

In an agent tool, ask for the `spec` skill with your idea, and then for the `plan` skill with the feature's name:

| | Spec | Plan |
|---|---|---|
| Claude Code | `/hum:spec <your idea>` | `/hum:plan shopping-list` |
| Codex CLI | `$hum:spec <your idea>` | `$hum:plan shopping-list` |
| OpenCode | "Use the hum-spec skill for <your idea>" | "Use the hum-plan skill for shopping-list" |

Both skills ask for the `strong-reasoning` role. You can also write either document by hand: [the formats](formats.md) say what Hum reads, and `hum validate` checks it.

## The spec

The spec is `hum/specs/<feature>/spec.md`. The agent reads what your project already says, then asks you about what would change the spec, a few questions at a time. It writes down:

- **the problem**, and who has it;
- **the scope**: what the feature does, and what a reader could expect that it doesn't do;
- **business rules** (`BR-n`): what holds in every case;
- **acceptance criteria** (`AC-n`): what someone could watch happen, or fail to happen;
- **open questions** (`OQ-n`): what nobody knows or has decided yet.

**"I don't know" is a good answer.** It becomes an open question. A guess written as a rule would be built, reviewed and accepted as if you had decided it.

The agent also looks up facts from outside that limit the feature, such as a regulation or what a service allows, and gives the source. What the feature should do stays yours to say.

### Changing a spec

Ask the `spec` skill for the change, for example "record the answer to OQ-2: we don't convert units". An answered question stays in the spec with its answer after it, and the rules and criteria it changes are updated with it:

```markdown
- **OQ-2. Do we convert between units, such as grams and ounces?** Answered: no. A cook who mixes units sees two lines.
```

An entry keeps its ID for good, since plans, code and pull requests cite it. When the feature has a plan, the agent tells you which of its items the change touches.

## The plan

The plan is `plan.md`, next to the spec. It is the document to read most closely: a wrong decision in it is repeated in every item. The agent reads the spec and the code, and writes:

- **technical decisions** (`TD-n`): what several items need settled once, each with its reason. Reasoning that several files rest on goes here as well, so that the code can cite it, as `SL/TD-1`, and no comment has to repeat it;
- **work items**, each with what it depends on and why, its footprint, its acceptance criteria and its tests;
- **shared-file rules**, for the files several items change.

Some decisions rest on something outside your project: a library, a service, a problem the project hasn't met before. The agent looks those up when a wrong choice would be costly to undo. It doesn't for a feature that needs nothing new, and what your project already does wins over a general best practice.

What to look for when you read one:

- **Decisions that say what they rest on.** One that comes from research gives its source and what was turned down. One marked as not verified couldn't be looked up, for example because the session had no web access: check it before you approve.
- **Items sized by what you can verify.** One item is one capability a user would recognise, in one pull request. Each item costs you a whole review, so an item that is thin for no reason is a cost.
- **Few steps in sequence.** Items that don't depend on each other can be built at the same time. A dependency that only exists because two items must agree on an interface can go: settle the interface in a technical decision.
- **A spike for each question that blocks an item.** A spike is an item that answers an open question with a throwaway prototype. Its result is a finding, not code to merge.
- **Footprints that look right.** `hum next` compares them to say [what can run together](next.md#the-four-groups). One that is too narrow lets two items collide.

### Shared-file rules

Some files are changed by nearly every piece of work: a registry, a translation file. A [rule in the plan](formats.md#plan) says how items share one. `hum shared-files` suggests rules from the git history:

```sh
hum shared-files
```

```text
Read 64 pieces of work from origin/main. A merge counts as one, and so does a commit made straight on the branch.

Files changed by 3 pieces of work or more, with the rule their changes suggest:

  src/i18n/en.json  add-only  31 pieces of work, 38 commits, +412 -9 lines, 29 of 31 nearly all additions
  src/server.ts     serial    12 pieces of work, 15 commits, +96 -71 lines, 3 of 12 nearly all additions
```

It only reads, and needs neither a `hum/` folder nor a network. The `plan` skill runs it and offers you what concerns the plan. **You decide which rules go in.** The history says how a file was changed, not how this feature will change it.

How it counts:

- **A piece of work** is what reached the branch in one go: a merge, a squashed pull request, or a commit made straight on it. A pull request merged by rebase leaves nothing that ties its commits together, so each of them counts as one.
- It reads the default branch as `origin` was last fetched, or the branch you are on when git doesn't know the default one. It goes back 500 pieces of work at most.
- A file is listed when at least three pieces of work changed it, and at least one in fifty of them all. The fifteen changed by the most pieces of work are shown, then by the most commits. The change that creates a file isn't counted, and a file that moved keeps its history.
- **`add-only`** is suggested when at least 90% of the lines changed were added, over all the changes and in at least half of the pieces of work. **`serial`** is suggested for any other file. A wrong `add-only` lets two items rewrite the same lines at the same time, so when in doubt, choose `serial`.
- Lockfiles, generated files, snapshots and vendored code are left out, by the rules [a reviewer's diff](review.md) is filtered with, and so is `hum/specs/`.
- With fewer than ten pieces of work, it says that the history is too short to tell.

It lists files, not folders. When several items each add a numbered file to one folder, as with database migrations, the folder needs a `serial` rule that no history of a single file shows.

### Changing a plan

Ask the `plan` skill for the change. An item keeps its ID, and a new one takes the next free number. After the change is merged, `hum sync` brings the control room up to date.

## Approval

A new spec or plan starts as `status: draft`. When you are happy with it, it becomes `status: approved`, but the word alone approves nothing:

> **Merging the document into the default branch with `status: approved`, through a pull request, is the approval.** It counts when the person who merges is someone [the project trusts](github.md#who-hum-listens-to).

- The spec comes first. A plan can be drafted while its spec is still a draft, but `hum validate` refuses an approved plan whose spec isn't.
- Every later change to an approved document is approved the same way, by whoever merges it.
- A document pushed to the default branch without a pull request isn't approved. See [the exact rule](formats.md#approval).

Once the plan is merged:

```sh
hum sync   # puts the items in the control room
hum next   # says which can start
```

Then [build an item](build.md).

## Checking a document

```sh
hum validate hum/specs/shopping-list
```

It lists each problem with its file and line: an ID used twice, a dependency with no reason, an item with no acceptance criteria. Both skills run it before they call a document done. It checks the form. Whether the document says what you want is yours to judge.

## Extra structure

Some models do better with more than a goal. Each skill keeps a template of its document and a list of steps in its `references/` folder, and reads them only in the sessions the project lists under [`structure`](formats.md#extra-structure), for the role `strong-reasoning`: `plan-template` stands for the template of the document being written, the spec's or the plan's, and `step-list` for the steps.
