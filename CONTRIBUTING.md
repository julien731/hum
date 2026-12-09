# Contributing to Hum

Thanks for your interest. Hum is pre-alpha and its design changes often, so please **open an issue before writing a pull request**. That way nobody spends time on something that is about to change.

## Original work

Learning from other projects is encouraged. Studying how other tools solve a problem, on your own or with an AI assistant, is a good way to find better ideas. What lands in Hum must still be written for Hum:

- **Take inspiration, not text.** Don't copy or closely paraphrase another project's code, prompts, templates or documentation.
- **Reuse only what the license allows, and credit it.** If a piece of another open-source project really is the best solution, check that its license is compatible with MIT, keep its copyright notice, and mention it in the pull request.

## No private data

This repository is public. Never commit:

- data from private projects, including measurements, logs or examples taken from them;
- secrets, tokens or credentials (secret scanning with push protection is on, but do not rely on it);
- personal information about anyone.

Test fixtures and examples use made-up projects.

## AI-assisted contributions

Hum is built with AI agents, and contributions written with AI assistance are welcome. You are still responsible for every line: read it, understand it and test it before you submit. The original-work rule applies to what the assistant writes too.

## Pull requests

- Keep one pull request to one change, and describe what it changes, why, and how you checked it.
- Follow the [principles](PRINCIPLES.md). If a change conflicts with one, discuss it in an issue first.
- A change that touches an agent workflow must work in every supported tool (Claude Code, Codex CLI and OpenCode), not just the one you use.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
