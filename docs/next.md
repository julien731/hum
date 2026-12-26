# What comes next

`hum next` says what to work on. It works the answer out each time, from the approved plans, the pull requests and the control room, and stores nothing: nobody updates a status by hand, and the answer can't go stale.

```sh
hum next          # the answer, for a person
hum next --json   # the same answer, for a program
```

Run it from the project's root. It only reads: nothing changes in the control room or in any pull request. In an agent tool, the `next` skill runs it for you. To start one of the items it lists as ready, see [an item's run](item.md).

```text
3 items in 1 approved plan: 1 running.

Ready now
  SL-3  Spike on unit conversion (unblocks 0 items; areas: units)

Safe to run together
  SL-3

Waiting on you
  Answer OQ-2 in hum/specs/shopping-list/spec.md: Do we convert between units, such as grams and ounces?

Blocked
  SL-2  Tick items off
        waits on SL-1: its pull request isn't merged
```

## Which plans count

Only approved plans, by the same rule as [`hum sync`](github.md#syncing-a-plan): the plan and its spec on your disk must be what the default branch holds, merged there through a pull request by someone the project trusts. Any other plan is named under "Plans left out", with the reason. As for every command that reads the control room, `hum/config.yaml` must first be the copy on the default branch.

## Where an item stands

Hum works out each item's [state](formats.md#lifecycle-of-a-work-item) from facts other systems already hold:

| Fact | What it means |
|---|---|
| The item's pull request is merged | The item is accepted, and the items that depend on it can start |
| Its pull request is open and marked ready for review | It is in review: it waits on a person |
| Its pull request is a draft, or a run record shows it in progress | It is running: machines are working on it |
| Its issue carries `hum:blocked` | It is blocked, once work on it has started or could start |
| None of these, and every dependency is merged | It is ready |

**A pull request is an item's** when its description carries the item's evidence marker, `<!-- hum:evidence item=SL-2 -->`, and a person the project trusts opened it. The pull requests Hum opens carry the marker. For an item built by hand, add that line to the pull request's description. Only pull requests into the default branch count. When an item has several, the merged one says where it stands, and otherwise the open one opened last; one closed without being merged counts for nothing.

## The four groups

**Ready now.** The items that can start, each with how many items it unblocks and its areas. An item unblocks every item that depends on it, directly or not, and isn't accepted yet. The list is ranked by that number, then by the order of the plans.

**Safe to run together.** The ready items that can all be built at once. Hum fills this group in the order of the list above: each item joins unless it collides with one already in. It doesn't search for the largest group there could be. Two items collide when their [footprints](formats.md#work-items) overlap:

- When both list paths, the paths are compared: two items collide when a path of one is, or is inside, a path of the other.
- When either lists no path, their areas are compared instead.
- A path under an `add-only` [shared-file rule](formats.md#plan) never collides. The answer names the items that share such a file, since their pull requests will conflict there and both sides are to be kept.
- A path under a `serial` rule always collides, and so does a folder that holds one, even inside an `add-only` folder.
- The project's root, written `.`, holds every path.

**Waiting on you.** What only a person can do, ranked by how many items it unblocks, so your time goes where it releases the most work:

- pull requests to review and merge;
- questions Hum asked on an item and nobody has answered. The count includes the item itself, which can't move until the answer comes;
- the open questions of specs whose plans are approved.

**Blocked.** The items that can't start, each with its reasons:

- it waits on a dependency whose pull request isn't merged;
- a block is recorded on its issue, with who set it and why;
- someone holds it, or its whole feature;
- it collides with an item whose work has started, on a named path or area. For an item whose pull request is open, the files that pull request changes are compared, instead of the paths its plan predicted.

Accepted items appear in none of the groups.

## Holding work back

To keep an item from starting, put the `hum:hold` label on its issue. On a feature's issue, the label holds every item of the feature. Remove the label to release it.

A hold doesn't stop work that has already started, so `hum next` doesn't list it as a reason there. Work on an item has started when a run is building it, when its run stopped to ask a person and hasn't gone on yet, or when its pull request is open. Until the item is accepted, it also holds the files it touches: an item that would change them is blocked. When a person removes the `hum:blocked` label of an item whose run stopped, the item is listed as ready, and `hum item start` goes on with that run.

## What Hum leaves out

Only what trusted people did counts ([who Hum listens to](github.md#who-hum-listens-to)). A pull request an outsider opened with an item's marker isn't that item's, and a hold, a block or an answer from an outsider changes nothing. `hum next` ends with how much it left out, as counts only.

## Once an item is merged

`hum sync` closes as completed the issue of an item whose pull request is merged, and the feature's issue once every item's is.
