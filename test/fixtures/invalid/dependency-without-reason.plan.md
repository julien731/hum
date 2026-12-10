---
spec: shopping-list
status: draft
---

# Plan

## SL-1: Item SL-1

```yaml
id: SL-1
type: build
depends_on: []
footprint:
  areas: [lists]
```

**Acceptance criteria**

- **AC-1.** It works.

**Tests**

- Unit tests.

## SL-2: Item SL-2

```yaml
id: SL-2
type: build
depends_on:
  - item: SL-1
footprint:
  areas: [lists]
```

**Acceptance criteria**

- **AC-1.** It works.

**Tests**

- Unit tests.
