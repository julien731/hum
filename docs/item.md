# An item's run

A run is the building of one work item. `hum item` holds the steps of it that are plain code: starting, carrying on, checking, pushing, having it reviewed, handing it to a person, stopping to ask. Hum keeps count of what the run uses, and stops it at a limit rather than letting it go round in circles. For the checks, the push and the evidence, see [building an item](build.md). For the review, the QA pass and the hand-over, see [the final review and the QA pass](review.md).

```sh
hum item start SL-2     # start a ready item, or carry on with one that is started
hum item check SL-2     # run the project's checks, the guard on tests and the comment check
hum item push SL-2      # push, open or update the draft pull request, wait for CI
hum item review SL-2    # have the commit CI passed on reviewed
hum item contest SL-2 --finding F1 --reason "<why>"   # answer a major finding with a reason
hum item qa SL-2        # run the QA pass
hum item ready SL-2     # hand the pull request to a person
hum item block SL-2 --reason "<why>" --question "<what to ask>"
hum budget              # what the item of the current branch has used, against its limits
hum budget SL-2         # the same, for the item you name
hum report follow-up --title "<title>" --description "<what and where>"
```

Run them from the project's root. Like every command that reads the control room, they first check that `hum/config.yaml` is the copy on the default branch.

## Starting an item

`hum item start <ID>` starts an item that [`hum next`](next.md) lists as ready. For any other item it changes nothing and says why, in the same words as `hum next`:

```text
SL-2 can't start:
  waits on SL-1: its pull request isn't merged
```

Otherwise it:

- puts the checkout on the item's branch, `hum/<ID>`: the local branch if there is one, else the one on `origin`, else a new one from where the checkout stands;
- opens the item's [run record](formats.md#run-record) and labels its issue `hum:in-progress`;
- prints the brief.

The brief is what an agent needs to build the item, and all of it comes from the approved plan: the item's title, its section of the plan as it was approved (dependencies with their reasons, footprint, acceptance criteria, tests), the shared-file rules its footprint touches, what "done" means, and the limits, the commands that check it, push it, have it reviewed and hand it over, and the [extra structure](formats.md#extra-structure) the project gives this session, when it gives any.

## Carrying on

Run `hum item start <ID>` again for an item that is started, and it prints the brief followed by where the item stands:

```text
Where it stands
  Run SL-1-20261201T090000Z, started 2026-12-01T09:00:00Z.
  Steps
    build: strong-reasoning, codex, gpt-5.5, from 2026-12-01T09:00:00Z to 2026-12-01T09:30:00Z
    build: strong-reasoning, codex, gpt-5.5, since 2026-12-01T11:00:00Z
  Counted: 0 local fix rounds, 0 CI fix rounds, 0 review cycles.
  Pull request: none yet.
  Questions and answers
    Asked by olive:
      What does an empty list show?
    Answered by colin:
      A line saying the list is empty.
```

Once the item has been checked or pushed, it also says how the checks and CI last answered and for which commit, and shows the evidence its pull request holds. Once it has been reviewed, it says what the last review left open, and how the QA pass answered:

```text
  Review: cycle 1 fails on 9e8d7c6b5.
    AC-2 fails: `clear()` deletes every row of the list, ticked or not.
    F1 (major) `src/lists/clear.ts:9`: The query has no condition on `ticked`, so clearing removes unticked items too.
    F2 (major) `src/lists/tick.ts:21`: Nothing unticks an item after a clear.
    F2 is contested: The plan keeps a ticked item until the list is cleared, so there is nothing to untick after a clear.
  QA pass: fails on 9e8d7c6b5.
    AC-2 fails: Cleared a list with one ticked item and one unticked: both were removed.
```

The review is read from the comment it left on the pull request, and only when [an account the project trusts](review.md#the-comment-on-the-pull-request) wrote it.

Everything it prints is read at that moment from the approved plan, the run record, the item's pull request, the review a trusted account posted on it and the answers of people the project trusts. Nothing comes from a conversation or from a file on your machine, so a run started in one clone, or in one agent tool, goes on in another. A session in another tool, or on another model, is recorded as a step of its own.

## Stopping to ask

When an agent can't go on without a person, it runs:

```sh
hum item block SL-1 --reason "No design for the empty list." --question "What does an empty list show?"
```

Hum records the reason in the run record, labels the issue `hum:blocked` and `hum:needs-you`, and posts the question as a comment on it. Without `--question`, the reason is the question. An item waits on one question at a time.

Answer by replying on the issue. Once someone the project trusts has replied, `hum item start <ID>` shows the answer, marks the question as closed, takes both labels off, and the run goes on. A reply from anyone else is never shown and lifts nothing. Until then, `hum item start <ID>` says what the item waits on and exits with code 1.

Someone the project trusts can also block an item by hand, with the `hum:blocked` label. While the label is on, every step of the item is refused, `hum item check` and `hum item push` included, so nothing is pushed for it. Taking the label off lifts the block, and `hum item start <ID>` carries on from there. The run record doesn't hold a block set by hand, so the time under it counts as run time: an item blocked for longer than the time it had left stops on its time limit when it starts again, and asks.

The time an item spends blocked by `hum item block` or at a limit doesn't count as run time. Neither does the time it waits on a person once `hum item ready` has handed its pull request over: if the run goes on after that, `hum item start <ID>` records the wait as a block of its own, and no other step runs before it has.

## Limits and the budget

Each item has [limits](formats.md#limits), set under `limits` in `hum/config.yaml`: fix rounds after the project's checks fail, fix rounds after CI fails, review cycles, run time, and spending. `hum budget` prints where the item stands against them, and the same line ends the output of every `hum item` command:

```text
Budget for SL-2: time 1h 12m of 6h (4h 48m left) | local fix rounds 1 of 2 (1 left) | CI fix rounds 0 of 2 (2 left) | review cycles 0 of 3 (3 left) | spending not measured
```

Spending is what the agent tools report, never an estimate. The line says `spending not measured` until a tool has reported a cost. A review cycle is counted each time [the final review](review.md#review-cycles) gives a result, and the cycle that doesn't pass with none left stops the item.

At a limit, the step that would pass it is refused. The item is blocked with the limit as the reason, and a question is posted for a person, as if the agent had stopped to ask. When a trusted person answers, the run goes on with that limit granted once more: two more local fix rounds, another six hours, and so on with the project's own numbers. Time and spending are granted on top of what the run had used when it stopped, so one answer is enough for a run found long past its limit.

## Hooks

Hum's plugin adds three hooks to each agent tool. In a session on an item's branch, with a run under way, they:

- show the budget line when the session starts and at each turn, so the agent sees it without asking;
- refuse tool calls once a limit is reached, except a command that runs `hum` and nothing else, so the agent can still stop cleanly with `hum item block`.

In any other session they do nothing and print nothing. A hook never reads the network: it answers from a copy of the run under `.git/hum/`, which the `hum item` commands and `hum budget` keep up to date. Deleting that folder loses nothing. Once the item's pull request is merged, the next of those commands removes the copy, and the hooks go quiet on its branch.

| | Where the hooks are declared | What you have to do |
|---|---|---|
| Claude Code | `hooks/hooks.json` in the plugin | Nothing |
| Codex CLI | The same file | Trust the hooks once: run `/hooks` in an interactive session. Codex CLI skips untrusted hooks without a word, and asks again after an update that changes them |
| OpenCode | The plugin's entry file | Nothing |

The hooks are also how Hum learns which model a session runs on. When a `hum item` command runs in an agent session whose hooks haven't run, it says so, with how to turn them on, and records the step's model as not reported.

**The limits don't depend on the hooks.** Every `hum item` command checks them, so a run stops at a limit in a session where no hook runs. The hooks make the agent see the budget sooner, and stop it between two commands.

## Reporting what you find

`hum report` files what an agent or a person comes across outside the item being built, as a [report](formats.md#reports) of its own in the control room:

```sh
hum report follow-up --title "Clearing an empty list shows an error" --description "Clearing a list with no ticked items returns a 500."
hum report problem --title "<title>" --description "<what happened>"
hum report defect --item SL-1 --title "<title>" --description "<what is wrong>"
```

- `follow-up`: work outside the item, such as a bug that was already there.
- `problem`: a problem with Hum itself, such as a command that fails or guidance that turned out wrong.
- `defect`: a defect in an item that was already accepted, named with `--item`.

`--found-in <ID>` names the item whose work uncovered it. On an item's branch, that item is the default. A report is a candidate: it becomes planned work only through a pull request on a plan, or a person dismisses it.
