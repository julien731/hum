---
status: approved
---

# Pantry totals plan

## Technical decisions

- **TD-1. Totals reuse the conversion the pantry has.** `toGrams` in `src/units.js` stays the one place that knows the units.

## PT-1: Add up the notes of an ingredient

```yaml
id: PT-1
type: build
depends_on: []
footprint:
  areas: [totals]
  paths: [src/, test/]
```

**Acceptance criteria**

- **AC-1.** `total(notes)` in `src/totals.js` returns the sum in grams of notes such as `{ amount: 1, unit: "kg" }` and `{ amount: 250, unit: "g" }`: 1250 for these two.
- **AC-2.** `total([])` returns 0.
- **AC-3.** A note in a unit `toGrams` doesn't know makes `total` throw an error that names the unit.

**Tests**

- Unit, in `test/totals.js`: one test for each criterion.
