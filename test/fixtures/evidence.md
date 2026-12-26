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

## AI disclosure

Built by Claude Code with opus (strong-reasoning role).

## Where to look

`src/lists/clear.ts`: clearing deletes ticked items only.
