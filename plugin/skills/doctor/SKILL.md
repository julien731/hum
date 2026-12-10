---
name: doctor
description: Checks that Hum is installed correctly and up to date, and says how to fix what isn't. Use when the user asks to check, diagnose, repair or update Hum.
allowed-tools: Bash(node:*)
---

# Hum doctor

Hum's command-line tool ships inside this plugin. Its path is relative to the folder that holds this `SKILL.md` file (the skill folder):

```
node <skill folder>/../../scripts/hum.js doctor
```

1. Replace `<skill folder>` with that folder's absolute path and run the command from the user's current directory.
2. Show the report to the user exactly as printed.
3. For each line that starts with ✗ or !, explain in one sentence what it means and give the command the report suggests. Don't run update or install commands yourself unless the user asks you to.

If the command itself fails (for example `node` is missing), say so and tell the user that Hum needs Node.js 22 or later.
