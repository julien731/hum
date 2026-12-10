---
spec: shopping-list
status: approved
shared_files:
  - path: src/i18n/en.json
    rule: add-only
    reason: Every screen adds its own strings.
  - path: db/migrations/
    rule: serial
    reason: Migrations run in order.
---

# Shopping list plan

## Technical decisions

- **TD-1. Lists live in the database, not the browser.** So they follow the cook between devices.
- **TD-2. Units are normalised when stored.** Adding quantities is then a plain sum.

## SL-1: Build a list from recipes

```yaml
id: SL-1
type: build
depends_on: []
footprint:
  areas: [lists, recipes]
  paths: [src/lists/, db/migrations/]
```

**Acceptance criteria**

- **AC-1.** Choosing recipes creates a list holding every ingredient once.
- **AC-2.** Quantities with the same unit are added.

**Tests**

- Unit: adding quantities, including different units of the same ingredient.
- End to end: choose two recipes and check the list.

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

## SL-3: Spike on unit conversion

```yaml
id: SL-3
type: spike
footprint:
  areas: [units]
```

**Acceptance criteria**

- **AC-1.** A written answer to OQ-2, with the conversions a prototype handled.

**Tests**

- None: the finding is reviewed, not merged.
