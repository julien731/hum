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

## AI disclosure

Written by Claude Code (strong-reasoning role), reviewed by Codex CLI (different-family role).

## Where to look

`src/lists/clear.ts`: clearing deletes ticked items only.
