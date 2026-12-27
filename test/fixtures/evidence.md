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
