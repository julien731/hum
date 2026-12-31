# Measurements

`hum metrics` says what each work item took and what happened to it after it was handed over, for each item and for each pairing of agent tool and model. It is how a project finds out which models do well in which tool, and which ones need [extra structure](formats.md#extra-structure).

```sh
hum metrics                  # every feature in the control room
hum metrics shopping-list    # the features you name
hum metrics --json           # the same figures, for a program
```

Run it from the project's root. It only reads: the [run records](formats.md#run-record) in the control room and the pull requests on the code host. Nothing is stored, so the figures are worked out again each time, and nothing changes anywhere.

<!-- example: test/metrics/sample.ts -->
```text
Measurements of shopping-list: 4 items, 3 with a run on record.

Time and cost
  Item   Building  Machine review  Person's review  Blocked  Cost
  SL-1   50m       10m             3h               0s       $0.75 for 2 of 3 steps
  SL-2   2h 45m    35m             26h              0s       $1.25 for 3 of 7 steps
  SL-3   1h 10m    10m             –                3h       not measured
  SL-10  –         –               –                –        –

Fix rounds and review cycles
  Item   Local fix rounds  CI fix rounds  Review cycles
  SL-1   0                 0              1
  SL-2   1                 2              3
  SL-3   3                 0              1
  SL-10  –                 –              –

Findings and comments, per 1,000 changed lines
  Item   Changed lines  Major findings  Minor findings  Comment lines
  SL-1   200            0.0             15.0            60.0
  SL-2   340            8.8             8.8             50.0
  SL-3   80             12.5            0.0             not measured
  SL-10  –              –               –               –

After the hand-over
  Item   Reverted  Commits after ready  Changes requested  Defects
  SL-1   no        0                    0                  1
  SL-2   yes       1                    1                  0
  SL-3   –         –                    –                  –
  SL-10  –         –                    –                  –

Who built and reviewed
  SL-1   built by claude-code (opus), reviewed by codex (gpt-5.5): passes
  SL-2   built by claude-code (opus), reviewed by codex (gpt-5.5): fails, fails, passes
  SL-3   built by opencode (openrouter/z-ai/glm-5.3-flash), reviewed by claude-code (sonnet), not independent: fails
  SL-10  no run on record

Blocked, and why
  SL-3   2h: It reached its limit of 2 local fix rounds.
  SL-3   1h so far: Should a ticked item stay on the list?

By the tool and model that built
  Time and cost
    Pairing                                   Items  Building  Machine review  Person's review  Blocked  Cost
    claude-code (opus)                        2      1h 47m*   22m*            14h 30m*         0s*      $1.00 for 5 of 10 steps*
    opencode (openrouter/z-ai/glm-5.3-flash)  1      1h 10m*   10m*            –                3h*      not measured
  Fix rounds and review cycles
    Pairing                                   Items  Local fix rounds  CI fix rounds  Review cycles
    claude-code (opus)                        2      0.5*              1*             2*
    opencode (openrouter/z-ai/glm-5.3-flash)  1      3*                0*             1*
  Findings and comments, per 1,000 changed lines
    Pairing                                   Items  Changed lines  Major findings  Minor findings  Comment lines
    claude-code (opus)                        2      270*           5.6*            11.1*           53.7*
    opencode (openrouter/z-ai/glm-5.3-flash)  1      80*            12.5*           0.0*            –
  After the hand-over
    Pairing                                   Items  Reverted  Commits after ready  Changes requested  Defects
    claude-code (opus)                        2      1 of 2*   0.5*                 0.5*               0.5*
    opencode (openrouter/z-ai/glm-5.3-flash)  1      –         –                    –                  –

By the tool and model that reviewed
  Time and cost
    Pairing               Items  Building  Machine review  Person's review  Blocked  Cost
    codex (gpt-5.5)       2      1h 47m*   22m*            14h 30m*         0s*      $1.00 for 5 of 10 steps*
    claude-code (sonnet)  1      1h 10m*   10m*            –                3h*      not measured
  Fix rounds and review cycles
    Pairing               Items  Local fix rounds  CI fix rounds  Review cycles
    codex (gpt-5.5)       2      0.5*              1*             2*
    claude-code (sonnet)  1      3*                0*             1*
  Findings and comments, per 1,000 changed lines
    Pairing               Items  Changed lines  Major findings  Minor findings  Comment lines
    codex (gpt-5.5)       2      270*           5.6*            11.1*           53.7*
    claude-code (sonnet)  1      80*            12.5*           0.0*            –
  After the hand-over
    Pairing               Items  Reverted  Commits after ready  Changes requested  Defects
    codex (gpt-5.5)       2      1 of 2*   0.5*                 0.5*               0.5*
    claude-code (sonnet)  1      –         –                    –                  –

A pairing's figures are the means of its items', except the three per 1,000 lines, which are taken over
all the lines its items changed, and Reverted, which counts the items.
* rests on fewer than three items.

Ignored: 1 record, 2 comments and 1 pull request from people this project doesn't trust.
```

## What each figure means

Every figure comes from a fact Hum holds. Nothing is estimated: where there is no fact, the figure shows a dash, or says why.

| Figure | What it is | Where it comes from |
|---|---|---|
| Building | The time the item's build sessions were open, less the time they spent waiting on the review and the QA pass, which run meanwhile. A session left open counts until it ends, and one still open counts up to now | The `build` steps of its runs |
| Machine review | The time its review cycles and its QA passes took, including one that failed or was stopped | The `review` and `qa` steps |
| Person's review | From the pull request being marked ready for review to its merge. `not merged yet` until then | The pull request |
| Blocked | The time the item waited on an answer: a question, or a limit it reached. Each wait is listed with its reason under "Blocked, and why". The wait for a person's review isn't part of it | The `blocks` of its runs |
| Cost | What the agent tools reported spending, added up, with how many steps reported anything. A review and a QA pass report theirs. A build session reports none to Hum, so an item's cost usually covers two steps of three, and says so. `not measured` when no step reported a cost, which is not the same as nothing | `costUsd` on each step |
| Local fix rounds | How many times the project's checks failed again after a fix | The run record |
| CI fix rounds | How many times CI failed again after a fix | The run record |
| Review cycles | How many review cycles gave a result. "Who built and reviewed" lists the strict result of each, oldest first | The run record |
| Changed lines | The lines added and removed in the files the last review cycle was handed: lockfiles, generated files, snapshots, vendored code and what `review.ignore` names are [left out](review.md#what-the-diff-leaves-out) | `changedLines` of the last cycle |
| Major and minor findings | What every review cycle raised, for each 1,000 changed lines | `findings` of every cycle |
| Comment lines | The added lines that hold a comment, for each 1,000 changed lines, in those same files. A line of code that ends with a comment is one, and so is a line of a docstring. A file of a kind Hum doesn't know counts none. `not measured` for a cycle recorded without the count | `commentLines` of the last cycle, which `hum item review` counts |

An item with no run on record shows dashes: it wasn't built with Hum, or not yet. When an item had several runs, their times, rounds, cycles and costs are added up.

## After the hand-over

A build that passes its review can still cost a person time. Three things show it:

- **Reverted.** The default branch holds a commit, made after the item's merge, that undoes it: its message says `This reverts commit` followed by the merge's commit, as `git revert` writes it, or `Reverts #` followed by the pull request's number, as GitHub's Revert button writes it. A merge undone by hand, with neither, isn't seen.
- **Rework.** "Commits after ready" counts the commits pushed to the pull request after it was marked ready, not counting a merge of another branch into it. GitHub lists 250 commits of a pull request and no more, so one that holds that many shows `not measured`: a cut list would count too few. "Changes requested" counts the reviews that asked for changes, from the people [the project trusts](github.md#who-hum-listens-to).
- **Defects.** The reports filed with [`hum report defect --item <ID>`](item.md#reporting-what-you-find) that name the item, except the ones a person dismissed or closed as not planned.

Reverted and Defects stay empty until the item is merged, and the other two until its pull request is marked ready.

## For each pairing

A pairing is an agent tool and a model, such as `claude-code (opus)`. The same tables come twice more: once with the items grouped by the pairing that built them, once by the pairing that reviewed them. The names are the ones the sessions' hooks and the review's settings reported, so the same model can appear under two names if a tool names it two ways.

- A pairing's figures are the means of its items' figures. The three figures per 1,000 lines are taken over all the lines its items changed instead, so a small item doesn't weigh as much as a large one, and Reverted counts the items that were, as `1 of 4`.
- A figure counts only the items that have it. A pairing's cost says how many of its items' steps reported one.
- **A figure that rests on fewer than three items is marked with `*`.** One item says little about a model.
- An item that changed hands, built by one pairing and carried on by another, is in a group of its own, named after both in order. An item built in a person's own terminal is under `no agent tool`.

## What is left out

Only what [trusted people](github.md#who-hum-listens-to) wrote counts: a run record, a pull request, a request for changes or a defect report from anyone else is left out, and the last line says how much was, as counts only.

## For a program

`hum metrics --json` prints the same figures: `features`, the `items`, and the groups under `builders` and `reviewers`. Times are in milliseconds (`buildingMs`, `machineReviewMs`, `personReviewMs`, `blockedMs`), and a figure Hum has no fact for is absent rather than zero. An item's `cost` holds `usd` when a step reported one, with `steps` and `reported`. In a group, each figure comes with the number of `items` it rests on.

## The pairing trial

Measurements of real work compare items that differ. The pairing trial compares pairings on the same item: each one builds the item of the made-up project in `test/fixtures/trial-project/`, once on the build skill's main text and once with the [extra structure](build.md#extra-structure), with nobody in the session.

```sh
npm run test:pairings
```

It belongs to Hum's own repository and runs on a contributor's machine only: it calls real models with your logins and your keys, for two whole builds for each pairing. It needs:

- the sandbox repository and its token in `.env`, as for [the build trial](../CONTRIBUTING.md#the-build-trial), which it shares everything else with: the sessions run outside their tool's sandbox, with the sandbox's token as their only GitHub token, and the run cleans up after itself unless you pass `--keep`;
- each pairing's tool installed and able to run its model. For OpenCode that means `opencode models` lists the model, which it does once the provider is set up, for instance with `OPENROUTER_API_KEY` in your environment. A key never goes into this repository.

Without `HUM_TEST_PAIRINGS` in `.env`, the pairings are Claude in Claude Code (`claude-code=opus`) and GLM in OpenCode through OpenRouter (`opencode=openrouter/z-ai/glm-5.3-flash`). The variable lists others, as `<tool>=<model>` with commas between them.

**A pairing that isn't set up is reported as skipped, never as passed**, and so is every pairing when `.env` names no sandbox.

Each build gets a copy of the project of its own, so its item, its run and its pull request are nobody else's. The copies differ in one thing: the one built with the extra structure has a `structure` entry for the builder's tool, naming `plan-template`, `step-list` and `reasoning`. The review and the QA pass run on the same models for every build, the ones the build trial uses. Which tool reviews follows [Hum's own rule](review.md#who-reviews), so a build by Claude Code is reviewed in Codex CLI when it is installed, and "Who built and reviewed" says what did.

When the builds have ended, the trial prints them side by side, then what `hum metrics` says of their four features:

```text
| Item | Built by | Extra structure | Outcome | Strict review results | Build session cost |
| --- | --- | --- | --- | --- | --- |
| P4FA9C10-1 | claude-code (opus) | without | handed over | passes | $1.84 |
| P4FA9C11-1 | claude-code (opus) | with | handed over | fails, passes | $2.10 |
```

The rows above are made up, to show the shape. "Outcome" is `handed over` when the build reached a pull request a person can review, with its evidence, a review that passes and CI green, and says what is missing otherwise: a build that stopped short is measured all the same. "Build session cost" is what the tool's own headless session reported, which is in no run record, so it is not part of the Cost that `hum metrics` prints. Nobody reviews or merges these pull requests, so nothing after the hand-over is measured.

Each row rests on one build. The tables for each pairing put a pairing's two builds together, so read the rows, and run the trial more than once before concluding anything: two builds of the same item by the same model differ.

`test/pairings/trial.mjs` holds the trial and `test/pairings/sessions.mjs` starts the sessions. `test/pairings/trial.test.ts` runs the trial with the tools, the sandbox and `hum metrics` replaced by fakes, and `test/pairings/sessions.test.ts` starts the sessions with a fake in place of each tool.

### Results

A published result holds the date, the versions of Hum and of each tool, the table and the measurements as the trial printed them, and what they show: which pairing needs the extra structure, and the `structure` entry a project should set for it.

#### 31 December 2026: Claude in Claude Code, GLM in OpenCode

Three runs of each of the two default pairings, on Hum 0.0.0-dev at `9a5bd4a`, with Claude Code 2.1.358, Codex CLI 0.180.0 and OpenCode 2.5.1.

Codex CLI reviewed the Claude builds on `gpt-6-luna`, and their QA pass ran in Claude Code on `sonnet`. OpenCode reviewed the GLM builds and ran their QA pass on `openrouter/deepseek/deepseek-v4.1-flash`, set with `HUM_TEST_OPENCODE_MODEL`. An earlier run of the GLM pairing measured nothing and isn't counted: OpenCode's free model had reached its usage limit, so no review could start.

The twelve builds, put together from the runs' output, with one value for each run:

| Built by | Extra structure | Handed over | Building | Review cycles | Findings | Build session cost |
| --- | --- | --- | --- | --- | --- | --- |
| claude-code (opus) | without | 3 of 3 | 13m, 8m, 16m | 2, 1, 2 | none | $0.79, $0.74, $1.05 |
| claude-code (opus) | with | 3 of 3 | 6m, 18m, 16m | 1, 2, 2 | none | $0.75, $0.86, $0.90 |
| opencode (openrouter/z-ai/glm-5.3-flash) | without | 3 of 3 | 8m, 9m, 7m | 1, 1, 1 | none | $0.01, $0.01, $0.01 |
| opencode (openrouter/z-ai/glm-5.3-flash) | with | 3 of 3 | 8m, 9m, 10m | 1, 1, 1 | none | $0.04, $0.02, $0.01 |

What it shows:

- **Neither pairing needed the extra structure on this item.** Every build reached a pull request a person can review, with a review that passed, no finding and no fix round, with it and without it. These runs give no `structure` entry to set for either pairing.
- **The extra structure changed nothing that was measured.** Claude's builds took 6 to 18 minutes and one or two review cycles either way, and GLM's 7 to 10 minutes and one cycle either way.
- **The item is too small to tell the pairings apart.** A build changed 21 to 49 lines. A pairing that needs the extra structure would show it on work with more to plan.
- **The second review cycles came from the QA pass, not from the review.** In four of the six Claude builds, the QA pass showed that the project's own `toGrams` answers `NaN` for a unit named like a property every object has, such as `toString`, where the item's third criterion wants an error. The build fixed it, and the fix was reviewed again. No review found it, Codex CLI's or OpenCode's. The other two Claude builds and the six GLM builds were handed over with it.
- **So the rows differ by who checked, as much as by who built.** The trial gives each tool its own model for the review and the QA pass. The Claude builds and the GLM builds were checked by different models, and it is the QA pass on `sonnet` that made four Claude builds longer, and right where the others are wrong. Comparing builders takes the same reviewer and the same QA pass for both.
- **One difference showed where nothing was measured.** In the run whose review couldn't start, the GLM build with the extra structure tried again once, reported the problem and blocked the item, as the build skill says. The one without it scheduled a retry of its own in OpenCode instead of blocking. That is one build each.

What each run printed, up to the figures for each 1,000 lines. Left out: the tables after the hand-over, where nothing is measured, and the tables for each pairing.

Run 1, Claude in Claude Code:

```text
| Item | Built by | Extra structure | Outcome | Strict review results | Build session cost |
| --- | --- | --- | --- | --- | --- |
| P3F3AAA0-1 | claude-code (opus) | without | handed over | passes, passes | $0.79 |
| P3F3AAA1-1 | claude-code (opus) | with | handed over | passes | $0.75 |

Time and cost
  Item        Building  Machine review  Person's review  Blocked  Cost
  P3F3AAA0-1  13m       57s             not merged yet   0s       $0.12 for 2 of 5 steps
  P3F3AAA1-1  6m        29s             not merged yet   0s       $0.0721 for 1 of 3 steps

Fix rounds and review cycles
  Item        Local fix rounds  CI fix rounds  Review cycles
  P3F3AAA0-1  0                 0              2
  P3F3AAA1-1  0                 0              1

Findings and comments, per 1,000 changed lines
  Item        Changed lines  Major findings  Minor findings  Comment lines
  P3F3AAA0-1  40             0.0             0.0             25.0
  P3F3AAA1-1  29             0.0             0.0             34.5
```

Run 1, GLM in OpenCode:

```text
| Item | Built by | Extra structure | Outcome | Strict review results | Build session cost |
| --- | --- | --- | --- | --- | --- |
| PD1A8610-1 | opencode (openrouter/z-ai/glm-5.3-flash) | without | handed over | passes | $0.01 |
| PD1A8611-1 | opencode (openrouter/z-ai/glm-5.3-flash) | with | handed over | passes | $0.04 |

Time and cost
  Item        Building  Machine review  Person's review  Blocked  Cost
  PD1A8610-1  8m        20s             not merged yet   0s       $0.0064 for 2 of 3 steps
  PD1A8611-1  8m        24s             not merged yet   0s       $0.0080 for 2 of 3 steps

Fix rounds and review cycles
  Item        Local fix rounds  CI fix rounds  Review cycles
  PD1A8610-1  0                 0              1
  PD1A8611-1  0                 0              1

Findings and comments, per 1,000 changed lines
  Item        Changed lines  Major findings  Minor findings  Comment lines
  PD1A8610-1  30             0.0             0.0             33.3
  PD1A8611-1  27             0.0             0.0             37.0
```

Run 2:

```text
| Item | Built by | Extra structure | Outcome | Strict review results | Build session cost |
| --- | --- | --- | --- | --- | --- |
| PB94AB50-1 | claude-code (opus) | without | handed over | passes | $0.74 |
| PB94AB51-1 | claude-code (opus) | with | handed over | passes, passes | $0.86 |
| PB94AB52-1 | opencode (openrouter/z-ai/glm-5.3-flash) | without | handed over | passes | $0.01 |
| PB94AB53-1 | opencode (openrouter/z-ai/glm-5.3-flash) | with | handed over | passes | $0.02 |

Time and cost
  Item        Building  Machine review  Person's review  Blocked  Cost
  PB94AB50-1  8m        25s             not merged yet   0s       $0.0672 for 1 of 3 steps
  PB94AB51-1  18m       51s             not merged yet   0s       $0.12 for 2 of 5 steps
  PB94AB52-1  9m        23s             not merged yet   0s       $0.0047 for 2 of 3 steps
  PB94AB53-1  9m        27s             not merged yet   0s       $0.0053 for 2 of 3 steps

Fix rounds and review cycles
  Item        Local fix rounds  CI fix rounds  Review cycles
  PB94AB50-1  0                 0              1
  PB94AB51-1  0                 0              2
  PB94AB52-1  0                 0              1
  PB94AB53-1  0                 0              1

Findings and comments, per 1,000 changed lines
  Item        Changed lines  Major findings  Minor findings  Comment lines
  PB94AB50-1  29             0.0             0.0             34.5
  PB94AB51-1  42             0.0             0.0             23.8
  PB94AB52-1  21             0.0             0.0             47.6
  PB94AB53-1  21             0.0             0.0             47.6
```

Run 3:

```text
| Item | Built by | Extra structure | Outcome | Strict review results | Build session cost |
| --- | --- | --- | --- | --- | --- |
| P59F6040-1 | claude-code (opus) | without | handed over | passes, passes | $1.05 |
| P59F6041-1 | claude-code (opus) | with | handed over | passes, passes | $0.90 |
| P59F6042-1 | opencode (openrouter/z-ai/glm-5.3-flash) | without | handed over | passes | $0.01 |
| P59F6043-1 | opencode (openrouter/z-ai/glm-5.3-flash) | with | handed over | passes | $0.01 |

Time and cost
  Item        Building  Machine review  Person's review  Blocked  Cost
  P59F6040-1  16m       50s             not merged yet   0s       $0.12 for 2 of 5 steps
  P59F6041-1  16m       47s             not merged yet   0s       $0.12 for 2 of 5 steps
  P59F6042-1  7m        22s             not merged yet   0s       $0.0044 for 2 of 3 steps
  P59F6043-1  10m       27s             not merged yet   0s       $0.0053 for 2 of 3 steps

Fix rounds and review cycles
  Item        Local fix rounds  CI fix rounds  Review cycles
  P59F6040-1  0                 0              2
  P59F6041-1  0                 0              2
  P59F6042-1  0                 0              1
  P59F6043-1  0                 0              1

Findings and comments, per 1,000 changed lines
  Item        Changed lines  Major findings  Minor findings  Comment lines
  P59F6040-1  41             0.0             0.0             24.4
  P59F6041-1  49             0.0             0.0             20.4
  P59F6042-1  23             0.0             0.0             43.5
  P59F6043-1  21             0.0             0.0             47.6
```
