# The final review and the QA pass

Before a person is asked to look at an item, two runs judge it, each in a fresh context with nobody in the session:

- **the final review** reads the change against each acceptance criterion, on another family of models than the one that built it when the project has one;
- **the QA pass** runs the result against each acceptance criterion.

Both are steps of [an item's run](item.md), like the checks and the push, and the [`build` skill](build.md) runs them. `hum item ready` then hands the pull request to a person.

```sh
hum item review SL-2    # the review, on the commit CI passed on
hum item contest SL-2 --finding F2 --reason "<why>"   # answer a major finding with a reason
hum item qa SL-2        # the QA pass, on the same commit
hum item ready SL-2     # hand the pull request to a person
```

Each one ends with [the budget line](item.md#limits-and-the-budget). A review or a QA pass waits for a whole agent run, which takes minutes and can take as long as [its time limit](#time-and-cost). An agent tool that cuts a long command short has to be told to give these two the time, or to run them in the background: a command that is cut short has judged nothing.

## Where they run

The review and the QA pass both read the checkout, so each refuses to start unless what it would judge is the commit as it was pushed:

- the checkout is on the item's branch, `hum/<ID>`;
- the item's pull request holds the commit the checkout is on;
- CI has passed on that commit, or the project has none;
- no file git tracks has a change that isn't committed.

Each refusal names the step that gets there, mostly `hum item push <ID>`.

## Who reviews

The tool comes from `review.reviewer` in [`hum/config.yaml`](formats.md#review-and-qa), by the tool that built the item, and the model is the one that tool has for the `different-family` role. Without the setting:

| Built in | Reviewed in |
|---|---|
| Claude Code | Codex CLI |
| Codex CLI | Claude Code |
| OpenCode | OpenCode, on another provider's model |

Claude Code and Codex CLI each run one vendor's models, so another tool is another family. OpenCode runs models of several, so it can review its own work, as long as `roles.different-family.opencode` names a model of another provider than the one that builds.

```yaml
roles:
  strong-reasoning:
    claude-code: opus
    codex: gpt-5.5
  different-family:
    claude-code: opus
    codex: gpt-5.5
```

The tool that built the item is the one its last build step names in the [run record](formats.md#run-record).

### When the review isn't independent

The review still runs when no other family can do it, and says what it is. That happens when:

- the reviewing tool isn't installed on the machine;
- `roles` has no `different-family` model for it;
- `review.reviewer` names Claude Code for what Claude Code built, or Codex CLI for what Codex CLI built;
- no session reported which tool built the item.

It then runs on a `strong-reasoning` model, in the builder's tool when that tool is installed and has one, else in the first tool that does. It is still a fresh context: the reviewer has nothing of the builder's session. But a model tends to agree with its own family, so the result is worth less, and Hum says so everywhere the result is shown:

- the command's output gives the reason: `Not independent: Codex CLI isn't installed on this machine.`;
- the review's comment on the pull request, and the Review section of the [evidence](formats.md#evidence), say that the review was not independent;
- the run record holds `independent: false` for the cycle.

When no installed tool has a `strong-reasoning` model, the command refuses and says which setting is missing.

## What the reviewer gets

- **Its instructions**: the text of the `review` skill.
- **The item, as its approved plan states it**: the item's section of the plan, with its acceptance criteria, its tests and its footprint.
- **The change**, as a diff of the item's branch against where it left the default branch, in a file Hum leaves at the project's root for the time of the run, `.hum-review.diff`. Git neither tracks nor reports that file, and Hum removes it when the run ends. Hum writes over that file only when it is its own, left by a review that was interrupted. Anything else at that path is left as it is: a file the project commits, a link, or a file of that name Hum never wrote. The review is then refused until the file is moved or deleted.
- **The depth**, light or full, and why.
- **The explanations to rule on**, when the evidence explains something [the checks](build.md#checks) found: each finding, and the Deviations section of the evidence.
- **The findings the builder contested** in the cycle before, each with the builder's reason.

Nothing else. The text of an issue, a comment or a pull request can come from anyone, so none of it reaches the reviewer. The evidence is read from the item's own pull request, which a trusted person opened, and an earlier review only from a comment a trusted account wrote.

The run has no write access: it can read and search the checkout, and change nothing. In Claude Code and OpenCode it can't run a command either. Codex CLI still runs commands and blocks what they would write. So nothing in a review depends on running anything: the checks and CI have passed on the commit already, and running the result is the QA pass's part.

### What the diff leaves out

A lockfile, a generated file, a snapshot or vendored code costs a reviewer attention and tells it nothing the rest doesn't. The diff leaves out:

- lockfiles, such as `package-lock.json`, `pnpm-lock.yaml`, `go.sum` and any `*.lock`;
- snapshots: `__snapshots__/` folders, `*.snap` and `*.snapshot`;
- vendored code: `vendor/`, `vendored/`, `third_party/` and `node_modules/` folders;
- generated files: minified files and source maps, `generated/` and `__generated__/` folders, and names such as `*.generated.*`, `*.gen.*`, `*.pb.go` and `*_pb2.py`;
- what the project's `.gitattributes` marks `linguist-generated` or `linguist-vendored`;
- the project's own patterns, under `review.ignore`.

Hum knows the first four by their names, and a name can be wrong: hand-written code in a folder called `generated/`, say. A file the project unmarks in `.gitattributes`, with `-linguist-generated` or `linguist-vendored=false`, is reviewed whatever its name looks like. As code hosts read that file, the last line that names a file decides. A pattern under `review.ignore` wins over both.

The diff ends with the names of the files it leaves out, so the reviewer knows they changed. A deleted file is given by its name and its number of lines.

### Depth

Hum works the depth out, not the reviewer:

- **full** when the change touches a path under [`review.sensitive_paths`](formats.md#project-configuration), or when it adds and removes more than `review.full_above` lines in the files the reviewer is handed, 400 unless set;
- **light** otherwise.

A light review reads the diff, and the code around it where a criterion or a finding depends on it. A full review follows each change into the code that calls it and the code it calls, and reads the tests as closely as the code. The command's output and the comment say which one ran and why.

## What the review returns

- **A verdict for each acceptance criterion**: passes, fails or can't tell, with what the reviewer read that shows it.
- **A ruling on each explanation**: accepted or refused, with the reason. An explanation is what the evidence says of a test that was deleted, skipped or weakened, or of a comment the comment check would refuse.
- **Findings**, each with a file, a line, why it matters, and whether it is major or minor. A major finding breaks something or misleads someone: a bug, a missing case, a test that can't fail, a comment that contradicts the code. A minor one costs a later reader time without misleading them: a comment that repeats the code, a name that could be clearer.

Hum numbers the findings `F1`, `F2` and so on, and works out the result itself. It is strict: the review **passes only when every criterion passes, no finding is major and every explanation is accepted**. A criterion the reviewer can't tell about doesn't pass. Minor findings are listed and counted, and don't fail the review.

```text
Review of SL-2, cycle 1, on 9e8d7c6b5: fails
  A full review by Codex CLI with gpt-5.5 (different-family role): it changes `db/migrations/004_ticked.sql`, a sensitive path.

Criteria
  ✓ AC-1 passes: `src/lists/tick.ts:12` sets `ticked` and keeps the row, and `tick.test.ts` covers ticking and unticking.
  ✗ AC-2 fails: `clear()` deletes every row of the list, ticked or not.

Major findings
  F1 (major) `src/lists/clear.ts:9`: The query has no condition on `ticked`, so clearing removes unticked items too.
  F2 (major) `src/lists/tick.ts:21`: Nothing unticks an item after a clear.

Minor findings, which don't fail the review
  F3 (minor) `src/lists/clear.ts:3`: The comment repeats what the query under it says.

Posted on pull request #14.
```

### A malformed answer

The reviewer answers in a fixed shape, and Hum checks it before anything is counted: one verdict for each criterion and no other, one ruling for each explanation, and every finding complete. An answer that doesn't hold is asked for once more, in a short run that is given the answer itself and what is wrong with its shape, and reads no file: nothing is reviewed twice. If the second answer can't be read either, the step fails and no review cycle is counted. The answer isn't asked for again when the first run used up the item's time or its spending: the item is blocked at that limit, [as at any limit](item.md#limits-and-the-budget).

The same goes for a run that failed or that Hum stopped at its time limit: no result, and no cycle counted. What those runs took in time, and what the tool reported spending, still counts. So does a review whose comment the code host refuses: the result is read back from the comment, so no cycle is counted without it, and the command prints what the review found before it asks to be run again.

## The comment on the pull request

Each cycle leaves one comment on the item's draft pull request. It names the commit that was reviewed, the depth, and the tool and the model, unless the project leaves the [AI disclosure](formats.md#evidence) out. Then come the verdicts with their evidence, the findings and the rulings. A hidden marker at its top holds the same result for Hum to read back.

Anyone can comment on a public repository, and copy that marker. So Hum reads a review only from a comment written by [an account the project trusts](github.md#who-hum-listens-to). A comment from anyone else counts for nothing: not for `hum item ready`, not when the item is carried on elsewhere, and its text never reaches the next reviewer.

The comment is where a review's findings live. The run record keeps what is counted: the reviewer's role, tool and model, the result, the depth, whether it was independent, the verdicts, and how many findings were raised, fixed and contested.

## Fixing or contesting

A review that doesn't pass leaves the builder two answers to each major finding.

**Fix it.** The fix is a new commit, so it is checked, pushed and reviewed again.

**Contest it**, when the reviewer is wrong about the item:

```sh
hum item contest SL-2 --finding F2 --reason "The plan keeps a ticked item until the list is cleared, so there is nothing to untick after a clear."
```

The reason is recorded in the run record. The next review is told each contested finding with its reason, and raises it again only if the reason doesn't hold. Only a major finding of the last review can be contested: a minor one fails nothing. A second reason for the same finding replaces the first.

A commit that was reviewed isn't reviewed again as it is, unless a finding was contested since: with nothing new to read, the answer would be the same.

Every cycle is a new run with a fresh context. It gets the change as it now stands, not the conversation of the cycle before.

## Review cycles

Each review that gives a result counts as a review cycle, against [`limits.review_cycles`](formats.md#limits), 3 unless set. The cycle that doesn't pass with none left stops the item: it is blocked with the limit as the reason, and a question is posted for a person, [as at any limit](item.md#limits-and-the-budget). So with the default, a third review that doesn't pass ends in a question. A review that passes never blocks. With none left, a new commit that needs a review ends in the same question, before any agent starts. Asking again for a commit that was already reviewed is only refused, and blocks nothing.

The run record counts a cycle's major findings as fixed once the next cycle has run: every one the builder didn't contest.

## The QA pass

`hum item qa <ID>` starts a second run, which exercises the result where the review reads the change: it calls the function, runs the command, starts the server, runs the one test that covers a criterion.

- It runs in the tool that built the item, on its `strong-reasoning` model, or in another installed tool that has one.
- It gets the text of the `qa` skill, the item as its approved plan states it, the project's [check commands](formats.md#checks), which show how the project is run, and the names of the files the branch changes.
- **It has write access, and is told to change nothing.** Running anything needs write access in two of the three tools. So once the run has ended, Hum looks for itself: when a file git tracks differs from the commit, or the checkout has moved off it, the pass is thrown away. No verdict is recorded, because what ran was no longer what was pushed. Put the files back and run it again. Files git doesn't track, such as a build's output, are left alone.

For each criterion it answers passes, fails or can't tell, with what it ran and what came back. The pass **fails when a criterion fails as it is run**. A criterion it couldn't exercise, such as one about a document, is no failure: the review ruled on it, and the pull request says where the two differ.

```text
QA pass of SL-2 on 9e8d7c6b5: fails
  Run by Claude Code with opus (strong-reasoning role).

Criteria
  ✓ AC-1 passes: Ran the tests of `src/lists/tick.test.ts`: a ticked item stays on the list, crossed out.
  ✗ AC-2 fails: Cleared a list with one ticked item and one unticked: both were removed.
```

Its verdicts go in the run record, next to the review's, with the role, the tool and the model that ran it. The record keeps every pass that gave a result, and the one that goes with a review cycle is the one on the same commit. A malformed answer is asked for once more, as for the review. The QA pass has no count of its own: it can run again after a fix, and its time and what it reports spending count against the item's limits. The review and the QA pass can run in either order, or at the same time: each reads the run record again right before it writes, and adds to what the other wrote. The control room has no way to refuse a write made on an old copy, so two that write in the same instant can still lose one, and so can a step that couldn't read the record again: run the step that was lost again.

**Turning it off.** With `qa.enabled: false` in `hum/config.yaml`, `hum item qa` says the pass is off and runs nothing, and `hum item ready` doesn't ask for one.

### Where the two disagree

When the review and the QA pass ran on the same commit and don't say the same of a criterion, `hum item qa` lists it, and `hum item ready` writes it under "Where to look" in the evidence:

```markdown
### Review and QA disagree

- AC-2: the review says it passes, the QA pass couldn't tell: The end-to-end test needs a browser, and this machine has none.
```

A disagreement is where a person's attention is worth the most: one of the two is wrong, or one of them couldn't see.

## Handing over to a person

`hum item ready <ID>` refuses unless, on the commit the item's pull request holds:

- the checks passed;
- CI passed, or the project has none;
- the last review, read from a trusted account's comment, passed;
- the QA pass passed, unless the project turned it off.

It lists everything that is missing at once, each with the step that gets there:

```text
SL-2 isn't ready for a person. Its pull request #14 holds 3f2a1b9c4, and:
  the review ran on 9e8d7c6b5, and the commit has changed since: `hum item review SL-2`
  it has no QA pass: `hum item qa SL-2`
```

When nothing is missing, it:

- writes the [Review section](formats.md#evidence) into the evidence: the commit, the cycle the review passed in, each criterion's verdict from both passes, the minor findings, and that the review was not independent when it wasn't;
- names the reviewer's and the checker's tool and model in the AI disclosure, unless the project leaves it out, and lists the disagreements under "Where to look";
- marks the criteria as verified on the item's record: with GitHub, it ticks them in the issue's task list;
- marks the pull request ready for review, and shows the item as in review;
- stops the item's clock.

From there a person reviews and merges. Hum never merges.

If the person asks for a change, `hum item start <ID>` takes the item back. Until it has, every step but `hum item ready` is refused, since the item's clock is stopped. The time it waited on them is recorded as a block and doesn't count as run time. A new commit needs its checks, its review and its QA pass again: the push takes the Review section out of the evidence, since it no longer speaks for the commit.

## Time and cost

Each review and each QA pass is a step in the [run record](formats.md#run-record), with the role it asked for, the tool, the model, when it started and ended, and the tokens and the cost the tool reported. A run that failed, was stopped or had to be asked again is a step too. The time and the cost of a cycle are on its steps, and what it concluded is under `reviews` and `qaPasses`.

- **Time.** A review gets `review.timeout_minutes`, 20 unless set, and a QA pass `qa.timeout_minutes`, 30 unless set. Neither gets more than the run time the item has left. No agent tool has a time limit of its own, so Hum keeps the time and stops the tool, with every process it started.
- **Cost.** Hum never estimates one. A tool that reports its cost has it recorded and counted against [`limits.spend_usd`](formats.md#limits). Codex CLI reports tokens and no cost, so its runs show as not measured, which isn't zero.

[`hum metrics`](measurements.md) adds these up for each item and for each pairing of tool and model.

## How the runs are started

Hum starts the agent tool's own command, `claude`, `codex` or `opencode`, in the project's root, and passes the instructions as the prompt. The reviewing tool needs to be installed and logged in, and doesn't need Hum's plugin.

A run with nobody in the session would otherwise start from your own setup. Hum passes the flags that keep it out: Claude Code runs without the MCP servers you have configured, whose tool definitions would go into every prompt, and OpenCode without the background service it would leave running. The session isn't kept in your list of sessions where the tool lets Hum say so.

## By hand

The `review` and `qa` skills are ordinary skills, so a person can ask for either in any agent tool:

| | |
|---|---|
| Claude Code | `/hum:review SL-2` |
| Codex CLI | `$hum:review SL-2` |
| OpenCode | "Use the hum-review skill on SL-2" |

The QA pass is asked for the same way, as `qa`. A review by hand is for your own reading. It posts no comment and counts for nothing: only `hum item review` and `hum item qa` record a result.
