# Hum's own specs and plans

Hum is built with Hum, so this folder holds Hum's own specs and plans, in the same place any project using Hum keeps them. It is not part of the installed plugin.

Each feature has a folder under `specs/` with two files:

- `spec.md`: the intent (the problem, the business rules, the acceptance criteria and the open questions).
- `plan.md`: the technical decisions and the work items, with their dependencies, the files each one is likely to touch, and how it is tested.

The formats are described in [docs/formats.md](../docs/formats.md).

| Milestone | Spec | Plan | State |
|---|---|---|---|
| M1: data model, control room and packaging | [spec](specs/m1-data-model/spec.md) | [plan](specs/m1-data-model/plan.md) | Done |
| M2: one work item end to end, and `next` | [spec](specs/m2-end-to-end/spec.md) | [plan](specs/m2-end-to-end/plan.md) | Current |
