# A template for the spec

Copy it to `hum/specs/<feature>/spec.md` and replace everything between angle brackets. A part with nothing to say is left out, except the acceptance criteria: a spec needs at least one.

```markdown
---
key: <KEY>
title: <the feature in a few words>
status: draft
---

# <the feature in a few words>

## Problem

<What goes wrong or can't be done today, for whom, and what it costs them. No solution yet.>

## Who it is for

- **<A kind of person>.** <What they are trying to do, and when.>

## Scope

In scope:

- <Something this feature does.>

Out of scope:

- <Something a reader could expect, and that it doesn't do. Say if it is for later.>

## Business rules

- **BR-1. <The rule in a few words>.** <What always holds, and why.>

## Acceptance criteria

- **AC-1.** <A situation, what someone does, and what they then see.>
- **AC-2.** <The same for a case that goes wrong: what is refused, and what is said.>

## Open questions

- **OQ-1. <The question>?** <What depends on the answer, and who could give it.>
```

For each rule, there is usually a criterion that would fail if the rule were broken. A rule without one is either missing a criterion or isn't a rule.
