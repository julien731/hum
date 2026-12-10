---
id: m1-data-model
key: M1
title: Data model, control room and packaging
status: approved
---

# M1: Data model, control room and packaging

## Problem

Hum's later milestones all need the same foundation, and none of it exists yet:

- **Files that describe the work.** The spec holds the intent, and the plan holds the decisions, the work items and how they depend on each other. Later steps (build, review, QA, `next`, the runner) read and write these files instead of the chat history. Without a fixed format, every step would invent its own.
- **A control room that mirrors the plan.** People should see where things stand, and answer questions, from a tool they already use. GitHub comes first. The control room shows the plan; it never becomes a second copy of it.
- **A way to install Hum in each supported agent tool.** Claude Code, Codex CLI and OpenCode must all load the same workflows from one source, and those workflows must be able to call Hum's CLI.

Everything after M1 builds on these three, so they have to be right first.

## Who it is for

- **The person running Hum on a project:** writes specs, approves plans, accepts results. They need formats that are pleasant to read and review in a pull request, and a control room that is always current without anyone updating it.
- **Agents running Hum's steps:** they need formats that are unambiguous to parse and validate, and a CLI that does the deterministic work for them.
- **Contributors to Hum:** they need a repository whose layout makes clear what ships and what doesn't.

## Scope

In scope:

- File formats for spec, plan, work item, run record, evidence and project configuration, with a validator.
- The lifecycle of a work item, and which states are stored and which are computed.
- The control-room adapter contract, an in-memory implementation, and a contract test suite every adapter must pass.
- Trust rules: which people's input Hum accepts as work or as context.
- The GitHub adapter.
- Packaging: one plugin folder that installs into all three agent tools, the bundled CLI, the release process, and the repository layout around them.

Out of scope, for later milestones:

- The workflows that build, review and verify work items, and the `next` command (M2).
- Running several items in one go, and gates approved by rules (M3).
- Other control-room adapters. The contract must allow them, but M1 ships only GitHub.
- Headless runs without a person in the chat (M4).

## Business rules

- **BR-1. Git owns structure.** Specs, plans, work items, dependencies, footprints and shared-file rules live in the project's git repository. If the same structure is changed in the control room, the next sync puts it back and says, in the control room, that structure changes go through a pull request on the plan.
- **BR-2. Store each fact once, compute the rest.** "In progress", "in review" and "done" are worked out from runs and pull requests, never typed by hand. The control room stores only what can't be worked out: blocked reasons, holds, priorities, answers to questions, run records.
- **BR-3. One writer per field.** Hum writes statuses, evidence and run reports. People write priorities, holds and answers. Neither overwrites the other.
- **BR-4. Syncing is idempotent.** Syncing a plan that hasn't changed changes nothing in the control room. The link between a plan's item IDs and the control room's records is kept in the control room itself, so syncing works from any clone.
- **BR-5. Only trusted input becomes work.** By default the repository owner and its collaborators with write access are trusted; the project configuration can add people. Every adapter reports who created each record, applied each label and wrote each comment. Anything from an untrusted person is never treated as work, never changes state, and is never passed to an agent as instructions or context.
- **BR-6. Every gate is a recorded state change.** Approving a spec or a plan, and accepting a run, leave a record a person or a written rule can produce and anyone can inspect. A spec or plan is approved by merging it with `status: approved` (OQ-1).
- **BR-7. Item IDs are stable.** Once a plan is approved, an item keeps its ID for good. Renaming, reordering or rewording an item never changes its ID, and a removed item's ID is not reused.
- **BR-8. Work items can be spikes.** A spike answers an open question with a throwaway prototype. Its result is a written finding, not code to merge.
- **BR-9. Agents file discovered work instead of fixing or dropping it.** Work an agent finds outside its item becomes a candidate in the control room. It only becomes planned work through a change to a plan.
- **BR-10. One source of workflows for every tool.** Each workflow is written once and installs into Claude Code, Codex CLI and OpenCode through their own plugin systems. A workflow that only works in one tool is not done.
- **BR-11. Only the plugin folder ships.** Everything a user installs comes from one folder of the repository. Source code, tests, fixtures, docs and Hum's own specs never ship.
- **BR-12. No private data.** Fixtures and examples use made-up projects.

## Acceptance criteria

- **AC-1.** This spec and its plan pass `hum validate` with no errors.
- **AC-2.** Running `hum sync` on this plan creates the matching records in GitHub. Running it again changes nothing.
- **AC-3.** An issue, a label and a comment from an untrusted account are ignored by sync and never appear in anything Hum passes to an agent. This is covered by the contract test suite.
- **AC-4.** If someone changes a dependency in GitHub, the next sync restores it from the plan and leaves a comment explaining why.
- **AC-5.** The in-memory adapter and the GitHub adapter both pass the same contract test suite.
- **AC-6.** One test skill, installed from the same plugin folder, runs in Claude Code, Codex CLI and OpenCode and successfully calls the bundled CLI.
- **AC-7.** A release puts the built plugin on the `release` branch with a new version, and each tool can install or update Hum from it.
- **AC-8.** CI fails if anything outside the plugin folder would ship, or if Hum's own skills sit in a folder an agent tool loads automatically.
- **AC-9.** CONTRIBUTING.md and AGENTS.md explain the repository layout and the formats.

## Open questions

- **OQ-1. Where is an approval recorded?** Answered: merging is the approval. A spec or plan is approved once it is on the default branch with `status: approved`, through a pull request merged by a trusted person. Usually the same pull request drafts the document and approves it: `status: approved` is set as part of the review, so approval never costs a second pull request. `status: draft` is only for deliberately merging a document that isn't approved yet. Git keeps the content and GitHub keeps who merged it. Changing an approved document later is another pull request, and its merge approves the change.
- **OQ-2. Which repository and accounts do the live GitHub tests use?** Answered: a public sandbox repository, `hum-sandbox`, created by the owner, and a fine-grained token that can only reach it. The repository is public so that an outsider can open issues and comment, which the trust tests need. A second GitHub account playing the outsider is optional. Without its token, the live outsider tests are reported as skipped, and those cases are covered only by the in-memory GitHub.
- **OQ-3. Does the npm package name and publishing account hold?** Proposed: `@julien731/hum`, published from a protected release environment that the owner approves. Blocks the npm part of M1-1 only.
- **OQ-4. Which Node.js version is the minimum?** Proposed: 22. The bundled CLI runs on the user's own Node.js, so a lower minimum reaches more users. To settle in M1-1.
