# Principles

These rules shape every design decision in Hum. When a proposal conflicts with one of them, the proposal changes or the principle is revised openly, never ignored.

## 1. Size work by how much a reviewer can verify

Not by how long it takes to build. Agents write code quickly; checking it is the slow and expensive part. A work item is one capability a user would recognise, delivered as one pull request. It is split only for a real reason: it ships at a different time, it depends on an open question, it belongs to a different area, someone else will build it in parallel, or it would conflict with work running at the same time. It is never split just to make it thinner.

## 2. People set the intent and judge the outcome

People approve the spec, approve the plan and accept the finished run. They also answer escalations when a run gets stuck. Everything in between is checked by machines (tests, adversarial review, QA against the acceptance criteria), and every check leaves evidence a person can inspect.

The plan gets the most careful human review. A wrong early decision carried into every later item is the main risk, and the plan is where it is caught.

## 3. Steps work from files and state, never from the chat

Every step reads and writes files and recorded state, never the conversation history. Every gate is a state change that either a person or a written rule can approve.

This is what lets Hum grow from a workflow you drive into one that runs unattended: automation means letting a rule approve a specific gate, not rewriting the system.

## 4. Store each fact once, where it belongs, and work out the rest

Specs and plans live in git. Pull requests, reviews and CI results live on the code host, such as GitHub. What cannot be derived (holds, priorities, blocked reasons, run records) lives in the control room. Everything else, such as "in review", "done" or "what to work on next", is computed on request. Nobody updates a status by hand: if someone has to drag a card, the design is wrong.

## 5. Measure from the first run

Implementation time, review time, review cycles, findings, blocked items and cost are recorded from the start. Questions about sizing and process become experiments with data, not opinions.

## 6. Not tied to one model, agent tool or code host

No step depends on a specific model or agent tool. Workflows are written once and installed into each supported tool. Each step names the role it needs (for example "strong reasoning" or "a different model family from the one that wrote the code"), and each project maps roles to models. Using different model families is also what makes independent review possible.

No step depends on a feature only one code host has. GitHub is the first one Hum supports. What only GitHub offers can be used on top, never as something a step needs.

## Safety rules that never relax

Whatever gets automated, these always involve a person:

- deploying to production;
- adding a dependency;
- database migrations and security-sensitive changes are always shown to a person, even when every check passes.

A blocked item stops itself and the items that depend on it, never the whole run.

## Only trusted input becomes work

On a public repository anyone can open an issue or write a comment, and issues are Hum's work queue. Hum only treats as work, or as context for an agent, what comes from people on an allow-list (the repository owner and collaborators by default). Text from anyone else is never passed to an agent as instructions.
