# GitHub as the control room

The control room is where you follow Hum's work and answer its questions. With the GitHub adapter, that is your repository's issues. The plan in git stays the source of truth: `hum sync` makes the issues match it, and never the other way round.

## Setting it up

Name the repository in `hum/config.yaml` ([formats](formats.md#project-configuration)):

```yaml
control_room:
  adapter: github
  repository: owner/name
```

Then commit `hum/config.yaml` to the default branch, through a pull request or a push, before you run anything else. Hum only uses the settings the default branch holds: before it reads the control room, it compares the file on your disk with the copy on the default branch of the repository your checkout's `origin` names, and refuses if they differ, with `hum/config.yaml differs from the version on main`. So a change to who Hum trusts, made on a branch or by an agent during a run, takes effect only once someone with write access has put it on the default branch. Run Hum from a clone of the project's GitHub repository: a checkout with no `origin` on GitHub is refused.

Hum needs a GitHub token of an account that can write to that repository. It takes `GITHUB_TOKEN` if it's set, and otherwise the token of the GitHub CLI (`gh auth login`). The token is only ever sent to GitHub: Hum doesn't print it or store it.

A fine-grained token needs read and write access to the repository's issues. On a private repository it also needs read access to its contents and pull requests, which is how Hum checks the settings, that a plan was merged, and where each item's pull request stands. To [build an item](build.md), it needs read and write access to pull requests, since `hum item push` opens the item's draft pull request and writes its description, `hum item review` comments on it and `hum item ready` marks it ready for review, and read access to commit statuses and checks on a private repository, to see what CI answered. The push itself is git's, with your own git credentials. When the issues are kept in another repository than the code, the token needs that access to both.

## Syncing a plan

```sh
hum sync                                   # every approved plan under hum/specs/
hum sync hum/specs/shopping-list/plan.md   # one plan
hum sync --dry-run                         # list the changes without making them
```

Run it from the project's root. It says what it created, updated, restored and closed, and running it again changes nothing. Once an item's pull request is merged, sync closes its issue as completed ([how Hum knows a pull request is an item's](next.md#where-an-item-stands)).

- **The settings come first.** If `hum/config.yaml` isn't the copy on the default branch, nothing is read from GitHub's issues and nothing is synced, on a dry run too.
- **Only approved plans are synced.** A plan with `status: draft` is skipped, or refused if you name it.
- **Approved means merged.** [Merging is the approval](formats.md#approval), so Hum asks GitHub before it syncs a plan. The plan and its spec on your disk must be exactly what the default branch of `origin`'s repository holds, and that version must have arrived through a pull request merged by someone the project trusts. A plan you are still editing on a branch is skipped, or refused if you name it, and so is one pushed to the default branch without a pull request. This holds for a dry run too.
- **Plans are validated first.** If `hum validate` would report a problem in a plan, its spec or `hum/config.yaml`, nothing is synced.
- **Rate limits are respected.** When GitHub asks Hum to slow down, it waits and goes on. A request that fails because of a server error is tried a few more times.

## What Hum writes

| Hum | GitHub |
|---|---|
| A feature (its spec) | An issue titled `<key>: <title>`, such as `SL: Shopping list from recipes` |
| A work item | A sub-issue of the feature's issue, titled `<ID>: <title>`, such as `SL-2: Tick items off` |
| A dependency between items | A "blocked by" link between their issues |
| An item's acceptance criteria | A task list in the issue's body |
| A stored status | One of the labels `hum:in-progress`, `hum:in-review` and `hum:blocked`. The reason of a block is quoted at the top of the issue |
| A question for you (an escalation) | A comment on the item's issue, the `hum:needs-you` label, and the repository's owner as assignee. Your replies on the issue are the answers. Once the run has gone on with your answer, Hum marks the comment as closed and takes the label off |
| A run's record | One comment per run on the feature's issue, which Hum edits in place as the run moves on |
| A review cycle's result | One comment on the item's draft pull request, with the [result](review.md#the-comment-on-the-pull-request) in a hidden marker at its top. Hum reads it back only when a trusted account wrote it |
| An item handed to a person (`hum item ready`) | Its pull request is marked ready for review, its issue is labelled `hum:in-review`, and the criteria the review verified are ticked in the issue's task list |
| A report (`hum report`) | An issue of its own, labelled `hum:discovered`. A problem with Hum itself is also labelled `hum:problem`, and a defect in an accepted item `hum:defect` |
| An item removed from the plan | Its issue is closed as not planned |
| An item whose pull request is merged | Its issue is closed as completed, and the feature's issue once every item's is |

### The run comment

An [item's run](item.md) is recorded in a single comment on its feature's issue. It shows the item's outcome, its fix rounds and review cycles, and a line per step with the tool, the model and the times; the full [run record](formats.md#run-record) is in a hidden marker at its top. Hum rewrites that comment at each step instead of adding a new one, so the issue keeps one comment per run however long the run lasts. Don't edit it: Hum reads the run back from it.

### Labels

| Label | Meaning | Applied by |
|---|---|---|
| `hum:in-progress`, `hum:in-review`, `hum:blocked` | Where an item stands | Hum. You can also block an item by hand with `hum:blocked` |
| `hum:needs-you` | The item waits on your answer | Hum |
| `hum:hold` | Don't start this work | You |
| `hum:discovered` | A report, waiting to be planned or dismissed | Hum |
| `hum:problem` | The report is about Hum itself | Hum |
| `hum:defect` | The report is a defect in an item that was accepted | Hum |

Hum creates its labels in the repository the first time it needs them. One label is yours to apply: `hum:hold` on an item's issue, or on a feature's, keeps that work from starting ([what comes next](next.md#holding-work-back)). When the repository belongs to an organization there is no single owner to assign, so a question is shown by the label alone.

### Hum's part of an issue

In an issue's body, Hum only writes between two hidden markers:

```markdown
<!-- hum:begin {"record":"item","feature":"shopping-list","item":"SL-2","type":"build","synced":"1f0c9a4b7d2e"} -->
### Acceptance criteria

- [ ] **AC-1.** Ticking an item crosses it out and keeps it on the list.
- [ ] **AC-2.** Clearing the list removes ticked items.

<sub>Hum keeps this section in step with `hum/specs/shopping-list/plan.md`. …</sub>
<!-- hum:end -->
```

The opening marker is how Hum recognises its issues from any clone: it carries the item's ID from the plan, so there is no local file linking plans to issue numbers.

- **Write anything you like outside the markers.** Hum never changes it.
- **Tick the criteria as they're met.** Hum keeps the ticks when it rewrites the section.
- **Don't edit the rest of the section, or delete the markers.** An issue without them is no longer one of Hum's, and the next sync opens a new one.

## What the plan decides

An issue's title, its acceptance criteria, its parent and what blocks it come from the spec and the plan. If someone changes one of them in GitHub, the next sync puts it back and leaves a comment saying that the change belongs in a pull request on the plan. The same goes for closing as not planned an item the plan still has: Hum reopens it.

Labels of your own, assignees, milestones, comments and everything outside Hum's section are yours, and sync leaves them alone.

## Who Hum listens to

On a public repository anyone can open an issue or comment. Hum only takes into account what comes from people it trusts:

- the repository's owner;
- the people GitHub gives the write permission or more (the write, maintain and admin roles);
- the people listed under `trust.allow` in `hum/config.yaml`.

Everything else is ignored: an issue that imitates one of Hum's, a comment, or a label applied by someone who can triage but not write. It never becomes work, never changes a status, and is never shown to an agent. `hum sync` reports how much it left out, as counts only.

Hum must itself run as a trusted account, or it wouldn't recognise the issues it wrote. It refuses to sync otherwise.
