# A template for the plan

Copy it to `hum/specs/<feature>/plan.md`, next to the spec, and replace everything between angle brackets. `<KEY>` is the spec's key. Repeat the item section for each item, and leave out `shared_files` when no file needs a rule.

````markdown
---
status: draft
shared_files:
  - path: <a file several items change>
    rule: serial
    reason: <why the order of changes matters, or for add-only, what each item adds>
---

# <the feature> plan

<One or two sentences: what this plan builds, and in what order.>

## Technical decisions

- **TD-1. <The decision in a few words>.** <The reason, and what was turned down.>

## <KEY>-1: <What a user can do once this is merged>

```yaml
id: <KEY>-1
type: build
depends_on: []
footprint:
  areas: [<area>]
  paths: [<folder>/, <file>]
```

<What the item is for, in a sentence or two, and what it leaves to another item.>

**Acceptance criteria**

- **AC-1.** <A situation, what happens, and what can be seen.>
- **AC-2.** <The same for a case that goes wrong.>

**Tests**

- Unit: <the cases, the limits included>.
- End to end: <the path a user takes>.

## <KEY>-2: Spike on <the open question>

```yaml
id: <KEY>-2
type: spike
depends_on: []
footprint:
  areas: [<area>]
```

**Acceptance criteria**

- **AC-1.** <KEY>/OQ-1 has a written answer, with what the prototype showed.

**Tests**

- None: <how the finding will be judged>.
````

An item that depends on another replaces `depends_on: []` with:

```yaml
depends_on:
  - item: <KEY>-1
    reason: <what it needs from that item>
```
