---
name: next
description: Shows what to work on next in a Hum project, namely the work items that are ready, the ones safe to run together, what is waiting on the user, and what is blocked and why. Use when the user asks what comes next, what is ready, what is waiting on them, or why an item is blocked.
allowed-tools: Bash(node:*)
---

# What comes next

Hum works out what comes next each time it is asked, from the approved plans, the pull requests and the control room. Nothing is stored, so the answer is current and nobody has to keep a status up to date.

Hum's command-line tool ships inside this plugin. Its path is relative to the folder that holds this `SKILL.md` file (the skill folder):

```
node <skill folder>/../../scripts/hum.js next
```

Replace `<skill folder>` with that folder's absolute path, and run the command from the user's current directory. Hum answers for the project in that directory. When it says there is no `hum/` folder there, pass that on: which project the user means is theirs to say, so don't go looking for one elsewhere.

Show the answer to the user as printed. Its four groups are the whole answer, and the order inside each group is Hum's ranking: what unblocks the most comes first.

- **Ready now**: items that can start.
- **Safe to run together**: ready items that don't touch the same files or areas.
- **Waiting on you**: pull requests to review and merge, and questions to answer.
- **Blocked**: items that can't start, each with its reason.

The command only reads. Starting an item, merging a pull request or answering a question stays the user's decision.

If the command refuses to run, show its message: it says what to fix. Add `--json` when a program needs the answer.
