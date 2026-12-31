# Building an item

The `build` skill takes one work item from ready to a pull request a person can accept: its checks pass, [its review and its QA pass](review.md) are clean, and its description holds the evidence for each acceptance criterion. A person reviews that pull request and accepts the item by merging it. Hum never merges.

In an agent tool, ask for the skill with the item's ID:

| | |
|---|---|
| Claude Code | `/hum:build SL-2` |
| Codex CLI | `$hum:build SL-2` |
| OpenCode | "Use the hum-build skill on SL-2" |

The skill asks for the `strong-reasoning` role. [`hum next`](next.md) lists the items that are ready.

## What the agent is told, and what it decides

The skill's text is short on purpose. It gives the goal, what "done" means and the commands below, and it leaves the order of work to the agent: what to read first, whether tests come before code, how to split the commits.

The item itself comes from `hum item start`, which prints it [as the approved plan states it](item.md#starting-an-item). An issue, a comment or a pull request can be written by anyone, so the agent takes no instruction from them.

The steps that are plain code are commands, and each refuses to run before what it depends on has passed:

```sh
hum item start SL-2                        # the brief, and where the item stands
hum item check SL-2 --evidence evidence.md # the project's checks, the guard on tests, the comment check
hum item push SL-2 --evidence evidence.md  # push, open or update the draft pull request, wait for CI
hum item review SL-2                       # the final review, on the commit CI passed on
hum item contest SL-2 --finding F1 --reason "<why>"   # answer a major finding with a reason
hum item qa SL-2                           # the QA pass, on the same commit
hum item ready SL-2                        # hand the pull request to a person
hum item block SL-2 --reason "<why>" --question "<what to ask>"
```

Each one ends with [the budget line](item.md#limits-and-the-budget).

## Checks

`hum item check <ID>` runs on the commit the checkout is on, which must be on the item's branch, `hum/<ID>`, with nothing left uncommitted: what is checked is what a push would send. The evidence file passed with `--evidence` is the one file that may stay uncommitted, as long as the commit holds no file at its path: a changed file of the project's counts, whatever it is passed as.

It runs, in this order:

1. the commands under [`checks.commands`](formats.md#checks) in `hum/config.yaml`, all of them, even after one failed;
2. the guard on tests;
3. the comment check, unless `checks.comments` is `false`.

```text
Checks for SL-2 on 3f2a1b9c4:
  ✓ Tests (npm test)
  ✗ Lint (npm run lint)
  ✓ The guard on tests
  ✗ The comment check

Lint failed (npm run lint). It ended with:
  src/lists/tick.ts:14:7 'done' is assigned a value but never used

The comment check found:
  src/lists/tick.ts:3: a comment cites the acceptance criterion AC-2
A comment says what the code can't, not which item, criterion or pull request it came from. Take these out, or say why one stays under "## Deviations" in the evidence, in an entry that names the file and what the comment cites.
```

For a failing command, Hum prints the end of what it wrote, at most 60 lines. A command is given the run time the item has left, and no more: past it, Hum stops the command and every process it started. A command has to leave the checkout as it finds it: when the commands pass but changed files that aren't ignored, or moved the branch, Hum records nothing, because they didn't run on the commit as it would be pushed.

A check that fails for the first time counts for nothing. A check that fails again on a new commit, after a failure, is a fix that didn't work: it counts as a local fix round. With none left, the item is [blocked and a person is asked](item.md#limits-and-the-budget).

### The guard on tests

A test that is deleted, skipped or left with fewer assertions can make a failing build pass. The guard compares the branch's test files with the default branch and fails for each of these. A test may move to another file, as long as it arrives as it left: one that is skipped or has fewer assertions where it arrives is reported there. See [which files are tests, and what it reads](formats.md#checks).

When the change is right, because the behaviour the test covered is gone, the evidence says so under Deviations, in an entry that names the file and gives the test in quotes:

```markdown
## Deviations

- `src/lists/list.test.ts`: the test "sorts by aisle" is gone. Sorting by aisle left this item when
  the plan was approved, and the code it tested with it.
```

An entry speaks only for what it names: a second test, or a suite skipped in the same file, needs its own words, as the check prints them. The check then passes, and says how many findings the evidence explains. Hum doesn't judge the reason: [the final review](review.md#what-the-review-returns) rules on each one, and a reason it refuses fails the review.

### The comment check

Agents copy the comments they find, so one comment that cites a work item brings more. The skill gives the rule: comment only what the code can't say, once, in the present tense; cite no work item, acceptance criterion or pull request; cite a business rule or a technical decision with its spec's key, as in `SL/BR-2`; leave out the story of the change and work for later.

A model given the rule writes far fewer such comments, but not none. So the check reads the comment lines the branch added and fails for [the citations a pattern can catch](formats.md#checks). One that has to stay is explained under Deviations, like a test. What a pattern can't catch is left to the final review, whose instructions hold the same rule: a comment that repeats the code is a minor finding, and one that contradicts it a major one.

## Pushing, and CI

`hum item push <ID>` refuses unless every check passed on the commit the checkout is on. Then it:

- pushes the branch `hum/<ID>` to `origin`, with your own git credentials, and never forces;
- opens the item's draft pull request into the default branch, or updates the description of the one it has;
- waits for CI on that commit.

```text
Pushed 3f2a1b9c4 to hum/SL-2.
Opened the draft pull request #14.

CI failed on 3f2a1b9c4:
  ✗ test: 3 tests failed
    https://github.com/example-org/recipe-box/actions/runs/1/job/2
  1 other check passed.
```

CI is passing once every check on the commit has finished and none failed; a check that was cancelled or timed out has failed. Hum prints each failure with its link. As with the local checks, the first failure counts for nothing, and a failure on a new commit after a failure counts as a CI fix round.

It waits a minute and a half, which is less than agent tools allow a command. When CI is still running after that, it says so and exits with code 1: run it again to go on waiting, which pushes nothing new, or pass `--wait <minutes>`.

**A project with no CI** is told so, and the step passes: when nothing has reported on the commit a minute after the push, Hum takes the project to have none.

The first push needs the evidence. Later ones only need `--evidence` when it changes: without it, Hum reads the builder's part back from the pull request.

## The review, the QA pass and the hand-over

Once CI has passed on a commit, two runs judge it, each in a fresh context with nobody in the session. See [the final review and the QA pass](review.md).

- `hum item review <ID>` has the change read against each acceptance criterion, in another agent tool and on another family of models when the project has one. Its result is strict, and is posted as a comment on the draft pull request. A major finding is fixed, which makes a new commit to check, push and review, or contested with `hum item contest`. Each review counts as a review cycle.
- `hum item qa <ID>` has the result run against each acceptance criterion. A project can turn it off.
- `hum item ready <ID>` refuses unless the checks, CI, the review and the QA pass have all passed on the commit the pull request holds. Then it writes what the two said into the evidence, marks the pull request ready for review and shows the item as in review.

The builder's session waits on each of these commands: a review or a QA pass takes minutes.

## Evidence

The pull request's description is the item's [evidence](formats.md#evidence). The builder writes five sections in a Markdown file:

```markdown
## Intent
What the change is for, in a few lines.

## Proof
For each acceptance criterion, by its ID: what shows it is met.

## Deviations
Where the work departs from the plan, and why. `None.` when it doesn't.

## Risk
**Level:** low

What could go wrong, and for whom.

## Where to look
Where a reviewer's attention matters most.
```

`hum item push` refuses evidence that lacks a section, has no risk level, or whose Proof doesn't name every acceptance criterion of the item.

Hum adds what it knows for itself, so that none of it rests on the builder's word:

- the commit the proof is for;
- the checks it ran on that commit, and what each answered;
- which agent tools and models built the item, reviewed it and ran its QA pass, unless the project leaves the [AI disclosure](formats.md#evidence) out;
- under Risk, the changes a reviewer is always shown, whatever level the builder gave: a new dependency, a migration, and a path the project calls sensitive (`review.sensitive_paths`). A file moved out of such a path is shown by the path it left.

At each push Hum writes its own parts again and leaves alone the sections it doesn't know, so a person can add screenshots or notes to the description.

`hum item ready` adds a Review section: what the review and the QA pass said of each criterion, on the commit a person is asked to look at. A later push takes it out, since it no longer speaks for the commit.

## Carrying on elsewhere

Nothing about a build is kept on the machine. A session in another clone, or in another agent tool, runs `hum item start <ID>` and gets the brief, the branch as it was pushed, and where the item stands: the pull request, the last result of the checks and of CI, what the last review left open, how the QA pass answered, the evidence written so far, and the answers to its questions. A session in another tool is recorded as a step of its own, and the AI disclosure names both.

## Extra structure

Some models do better with more than a goal. The skill keeps a plan template, a list of steps and a way to reason a problem through in its `references/` folder, and the brief names them only for the sessions the project lists under [`structure`](formats.md#extra-structure):

```yaml
structure:
  - role: strong-reasoning
    tool: opencode
    model: ollama/qwen3-coder:30b
    files: [plan-template, step-list]
```

[The pairing trial](measurements.md#the-pairing-trial) measures which pairings need it.

## What the build leaves to others

Work the agent finds outside the item, and problems with Hum itself, are filed with [`hum report`](item.md#reporting-what-you-find) instead of being done on the side: the item stays the size its plan gave it.

The build ends when `hum item ready` has handed the pull request to a person. Reviewing it from there and merging it are a person's steps.
