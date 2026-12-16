---
key: M2
title: One work item end to end, and `next`
status: approved
---

# M2: One work item end to end, and `next`

## Problem

M1 gave Hum its files, its control room and its packaging. Nothing uses them to do work yet:

- **Nothing takes a work item from the plan to a pull request a person can accept.** A person still drives each step in a chat: build, check, review, fix, write the pull request. The steps live in that conversation, so they can't be stopped and resumed, measured, or later run with nobody in the chat.
- **Review is where the time goes.** Agents write code quickly. Checking it takes most of the time, and much of that cost is the same for every pull request, whatever its size. Review has to earn its cost: one independent review of the finished item against its acceptance criteria, of the part of the diff that matters, as deep as the risk calls for.
- **Nobody computes what comes next.** Which items are ready, which can run together without colliding, and which of the person's own actions would release the most work is bookkeeping. Today a person does it by hand.
- **There are no numbers.** How large an item should be, how deep a review should go and which model suits which agent tool stay opinions until every run records what it took.
- **One set of instructions doesn't suit every model.** Hum runs on several model families (principle 6). Strong models are slowed down by step-by-step instructions written for weaker ones, and weaker models need more structure, not less. The same model also behaves differently from one agent tool to another.

## Who it is for

- **The person running Hum on a project.** They want to write a spec and a plan with an agent's help, start an item with one command, steer the build when they care to, be asked only when Hum is stuck, and receive a pull request whose evidence says what was checked and where to look. They want one command that says what to do next.
- **Agents running Hum's steps.** They need the item's goal and what "done" means, commands for the parts that are plain code, and a view of the time and budget they have left.
- **People choosing models.** They need measurements for each pairing of model and agent tool, taken the same way for all of them.

## Scope

In scope:

- The check that a project's settings match its default branch before Hum opens the control room.
- Skills to write a spec and a plan, to build one work item end to end, and to ask what comes next, in Claude Code, Codex CLI and OpenCode.
- The steps of an item that are plain code: starting and resuming, local checks, the guard on tests, the pull request and its evidence, waiting for CI, limits, and stopping to ask a person.
- One independent final review per item, and a separate QA pass whose future this milestone decides.
- A rule for the comments in the code Hum builds, held by a check in code and by the final review.
- `hum next`: ready now, safe to run together, waiting on you, blocked.
- Showing an agent its budget and the time it has used, and enforcing both.
- Measurements for every item and every pairing of model and agent tool, including stability after the merge.
- Shared-file rules suggested from the project's git history.
- A trial on a made-up project for comparing pairings, a trial on one feature of a real project, and Hum's first release.

Out of scope, for later milestones:

- Building several items in one go, stacked pull requests, gates approved by written rules, queue control by label, feature priorities, specialist reviewers and notifications (M3).
- Builds with nobody in the session, a worktree and a sandbox for each item, and comparing predicted footprints with the files really changed (M4).
- Control rooms and code hosts other than GitHub. The steps of an item still use nothing that only GitHub has (principle 6).
- Checking a result in a real browser.

## Business rules

- **BR-1. Settings come from the default branch.** Hum refuses to open the control room when `hum/config.yaml` differs from the copy on the project's default branch. It compares the whole file. Being on the default branch is enough, with or without a pull request, so first-time setup stays "commit the settings, then sync". The settings decide whose issues, comments and labels Hum reads, so a copy edited on a branch, or by an agent during a run, must not take effect before someone with write access has put it on the default branch.
- **BR-2. A step works from files and recorded state.** Everything a step needs comes from git, the pull request and the control room, never from the conversation. A step that was stopped can be started again in a new session, in another clone or in another agent tool, and carries on from where the item stands.
- **BR-3. "Done" is stated, the order of work is not.** An item is done when every acceptance criterion has evidence, the project's checks and CI pass, and the final review is clean: no major finding is left open. The agent chooses how to get there. The parts that are plain code (checks, pushing, waiting for CI) are commands, and a command refuses to run before what it depends on has passed.
- **BR-4. Checks are grounded outside the model.** Tests, lint, type checks, CI, `hum validate` and the guard on tests decide whether something passes. No skill asks a model to double-check its own work.
- **BR-5. One independent final review per item.** It runs in a fresh context, on a strong model, from a model family different from the one that wrote the code. It grades each acceptance criterion separately, with evidence, and gives a strict result: every criterion passes, or the item doesn't. Each finding is major or minor. A minor one, such as a comment that only repeats the code, is reported and measured but doesn't fail the item, so it never costs a review cycle on its own. There is no review after each step. When no other family is available, the review still runs in a fresh context on a strong model of the same family, and the run record and the pull request say that it was weaker (OQ-1).
- **BR-6. A reviewer reads what matters, as deeply as the risk calls for.** Lockfiles, generated files, snapshots and vendored code are left out of what the reviewer reads. A review is light for a small change to low-risk files, and full for a large one or one that touches authentication, payments, migrations or secrets.
- **BR-7. Tests can't be weakened to make them pass.** A test or an assertion that is deleted, skipped or weakened fails the item, unless the pull request says why and the final review accepts the reason.
- **BR-8. Hum's code enforces the limits.** An item has a limit on local fix rounds, on review cycles, on CI fix rounds, on time and on spending. The limits are generous, because an agent given too little stops early. Reaching one stops the item, records it as blocked with the reason and asks a person. Limits are never written into a prompt as the way to work.
- **BR-9. The agent can see its budget and its clock.** In every supported tool, an agent can see how much time and budget an item has used against its limits, and can't keep working past them.
- **BR-10. Skills are written lean, and structure is added per pairing.** A skill's main text gives the goal, the reasons and what "done" means. It has no instructions in capitals, no prompted self-checks, and it allows delegation without ever requiring it. Extra structure (a plan template, a list of steps, a reasoning prompt for models without a thinking mode) is kept in separate files, which an agent is pointed to only when the project's settings ask for it for a role, a model and a tool. Measurements decide which pairings need it.
- **BR-11. Every item is measured, per pairing of model and agent tool.** Time spent building, time spent in machine review and in a person's review, review cycles, fix rounds, findings per 1,000 changed lines, comment lines added per 1,000 changed lines, blocked items and cost. Cost is what the agent tool reports. Hum never estimates it, and says "not measured" when a tool reports nothing.
- **BR-12. "What next" is computed, never stored.** `hum next` works its answer out on request from the approved plans, the pull requests and the control room, and changes nothing. A dependency is satisfied once the pull request of the item depended on is merged (OQ-6). Two items are safe to run together when their footprints don't collide, or a shared-file rule covers the overlap.
- **BR-13. A person's time goes where it releases the most work.** What waits on a person (pull requests to review and merge, questions to answer) is ranked by how many items each would unblock.
- **BR-14. Only trusted input reaches a step.** An item's text comes from the approved plan on the default branch. Pull requests, answers, holds and reports count only when they come from trusted people, as M1's trust rules define them. A pull request that claims to be an item's but was opened by someone untrusted is not that item's.
- **BR-15. Some changes are always shown to a person.** A new dependency, a database migration and a change to security-sensitive code are named in the pull request even when every check passes. Hum never merges and never deploys: a person accepts an item by merging its pull request.
- **BR-16. Deviations are recorded, not silently made.** When an agent departs from the plan, the pull request says where and why.
- **BR-17. Agents report what they find outside the item.** Work outside the item is filed as discovered work (M1). A problem with Hum itself, such as a missing credential, a command that fails or guidance in a skill that turned out wrong, is filed the same way, so Hum's own instructions can be improved from real runs.
- **BR-18. No private data.** The trial on a real project leaves that project's name, code and numbers out of this repository. The pairing trial uses a made-up project, so its results can be published.
- **BR-19. Comments explain, they don't trace.** Code Hum builds comments only what the code can't say. It doesn't cite work items, acceptance criteria or pull requests: the pull request already links the code to its item, and an ID in a comment ages. A business rule or a technical decision is cited with its spec's key, since every spec and plan numbers from 1 and a bare `BR-2` can point at the wrong rule. Agents trust comments over the code and copy the density they find, so the rule is held by a check in code and by the final review, not by instructions alone. A project's own stated conventions win.

## Acceptance criteria

- **AC-1.** With a `hum/config.yaml` that differs from the default branch, every command that reads the control room refuses, with the same "differs from the version on main" message as for a plan, before it reads or writes anything there.
- **AC-2.** The `spec` and `plan` skills each produce a document that passes `hum validate`. The `plan` skill proposes shared-file rules taken from the project's git history.
- **AC-3.** From an approved, synced plan, the `build` skill takes one ready item to a pull request that is ready for a person: the project's checks and CI pass, the final review is clean, every acceptance criterion has a verdict with evidence, and the pull request's description holds the evidence in M1's format.
- **AC-4.** A build stopped part-way is resumed in a new session, and in another agent tool, with nothing but the repository and the control room.
- **AC-5.** The final review of an item built in Claude Code or Codex CLI runs in a fresh context on a model from another family when a second tool is installed. The run record names the role, tool and model of every step, and says so when the review fell back to the same family.
- **AC-6.** An item that reaches a limit is recorded as blocked with the reason, a question is posted for a person, and `hum next` shows it as waiting on that person. After a trusted answer, the build resumes with the answer.
- **AC-7.** A change that deletes or skips a test without a reason the review accepts fails the item.
- **AC-8.** In each of the three tools, an agent building an item is shown the time and budget used against the limits, and is stopped from working once a limit is reached.
- **AC-9.** `hum next` lists what is ready now, what is safe to run together, what waits on a person ranked by how much it unblocks, and what is blocked and why. It makes no change to the control room or to any pull request, and nothing from an untrusted person shows in its answer.
- **AC-10.** `hum metrics` reports the measurements of BR-11 for each item and for each pairing of model and agent tool, with reverts, rework and defects found after the merge.
- **AC-11.** The same work item of a made-up project is built by Claude in Claude Code and by GLM in OpenCode, each with and without the extra structure, and the results are published side by side with a finding: which pairing needs the extra structure.
- **AC-12.** One feature of a real project outside this repository is delivered through Hum: specified, planned, synced, and every item built, reviewed, verified and merged with Hum's steps. Every item has the measurements of BR-11, so they can be compared with that project's earlier numbers.
- **AC-13.** Whether the final review replaces the separate QA pass is decided by the rule in OQ-2, and the decision is written into this spec.
- **AC-14.** The `spec`, `plan`, `build` and `next` skills run from the same plugin folder in Claude Code, Codex CLI and OpenCode.
- **AC-15.** Hum's first release is cut once the trial of AC-12 has passed, and each of the three tools installs Hum from it.
- **AC-16.** The documentation says how to go from an idea to an accepted item, and `docs/formats.md` describes every format this milestone adds or changes.
- **AC-17.** A comment line an item adds that cites a work item, an acceptance criterion, a pull request, or a business rule or technical decision without its spec's key fails `hum item check`, unless the pull request's evidence explains it. The final review reports comments that repeat or contradict the code, and `hum metrics` reports the comment lines added per 1,000 changed lines for each pairing.

## Open questions

- **OQ-1. How does a review by another model family work in Claude Code and Codex CLI, whose subagents can't use another vendor's models?** Answered: Hum's command-line tool starts the review in another installed agent tool, without a person in it. A review of work built in Claude Code runs in Codex CLI, and the other way round; OpenCode can use another provider's model by itself. When no other family is available, the review falls back to a strong model of the same family in a fresh context, and the run record and the pull request's evidence say so.
- **OQ-2. Does the final review replace the separate QA pass?** Answered: measure first. Both run on every item of the real-project trial. QA is dropped if, over at least 5 items, it never fails a criterion that the review passed and that the owner confirms was really unmet. Otherwise it stays. If the trial's feature has fewer than 5 items, both keep running until 5 have been measured. The decision is written here, with the number of items it rests on.
- **OQ-3. How do the budget and the clock reach the agent?** Answered: both ways. A `hum` command reports them in every tool, and a hook in each tool shows them without being asked and refuses further tool calls once a limit is reached.
- **OQ-4. Which pairing without a Claude model is measured next to Claude?** Answered: GLM in OpenCode, through OpenRouter. The key stays in the owner's environment and never enters this repository.
- **OQ-5. How are pairings compared?** Answered: on one work item of a made-up project kept in this repository's test fixtures. A local script has each pairing build it, with and without the extra structure, and prints the results side by side. It can be repeated and published. Items of a real project are built with whichever pairing the owner picks.
- **OQ-6. When is a dependency satisfied?** Answered: when the pull request of the item depended on is merged. Starting an item on top of one that is built but not merged comes with M3's stacked pull requests.
- **OQ-7. Where does the build run?** Answered: in the session the person started, with that session's agent, so they can watch and steer. Builds with nobody in the session come with M4. The pairing trial runs the same skill through each tool's headless mode.
- **OQ-8. Is Hum's first release part of this milestone?** Answered: yes, and it closes it. The real-project trial runs from a working copy, so a fix found during the trial doesn't need a release. The first release is cut once the trial has passed, and M3 is built with it.
- **OQ-9. Which feature is the real-project trial run on?** The owner picks it before the trial starts. It should have at least 5 work items, so the QA decision (OQ-2) can be made from it alone.
