---
spec: shopping-list
status: draft
---

# Plan

## SL-1: Item SL-1

```yaml
id: SL-1
type: build
depends_on:
  - item: SL-9
    reason: Needs SL-9.
footprint:
  areas: [lists]
```

**Acceptance criteria**

- **AC-1.** It works.

**Tests**

- Unit tests.
