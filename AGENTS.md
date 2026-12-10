# Instructions for AI agents working on Hum

Hum is a framework for building software with AI agents. It is pre-alpha. Read [PRINCIPLES.md](PRINCIPLES.md) before proposing design changes.

## Hard rules

- **Original work.** You may study other projects for ideas, but never copy or closely paraphrase their code, prompts, templates or docs into Hum. Reuse something only if its license is compatible with MIT, and credit it. See [CONTRIBUTING.md](CONTRIBUTING.md).
- **Public repository.** Never commit private data: measurements or examples from private projects, secrets, personal information. Fixtures use made-up projects.
- **Every supported tool.** Workflows must work in Claude Code, Codex CLI and OpenCode. Don't use a feature only one of them has without a fallback for the others.

## Stack

- TypeScript on Node for the `hum` CLI.
- Workflows are written once as Agent Skills (`SKILL.md`) and installed into each tool through its plugin system.

## Where things go

- `hum/` holds Hum's own specs and plans. Read the relevant spec and plan before working on a milestone. The current one is [M1](hum/specs/m1-data-model/plan.md).
- Never put skills or agents in `.claude/`, `.agents/`, `.codex/` or `.opencode/`. Agent tools load those folders automatically, so contributors would run Hum's unreleased workflows by accident.
