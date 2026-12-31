<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/hum-logo-dark.svg">
    <img src="brand/hum-logo-light.svg" alt="Hum" width="240">
  </picture>
</h1>

> **Pre-alpha.** Nothing here works yet. The design is still moving, and commands, file formats and names will change without notice. This notice stays until the first feature has been delivered end to end with Hum.

**Hum is a framework for building software with AI agents.** A person writes the intent (the spec) and the decisions (the plan). Agents build, review and verify. The person accepts the result.

A factory that hums runs steadily with nobody watching. That is where Hum is headed: first a workflow you drive yourself, then one that runs unattended and only stops to ask when it needs you.

## Why another framework

Most AI development workflows keep the shape of the process teams used before AI: thin user stories, a backlog, and a human gate at every step. With agents, writing the code is fast, and review becomes the bottleneck. Much of a review's cost is fixed per pull request, so many thin stories mean paying that cost again and again, and short stories leave nothing running while you are away.

Hum changes how work is planned and sized, not just how it is carried out:

- **Fewer, larger work items.** One capability a user would recognise, one pull request, sized by how much a reviewer can verify.
- **People sign off at three points:** the spec, the plan, and the finished run. Machines check everything in between and leave evidence.
- **"What next" is computed, not tracked by hand.** The plan holds dependencies and the files each item is likely to touch, so Hum can tell what is ready, what can safely run in parallel, and what is waiting on you.

See [PRINCIPLES.md](PRINCIPLES.md) for the rules behind the design.

## The workflow

[From an idea to an accepted item](docs/workflow.md) goes through Hum once: setting a project up, writing a spec and a plan, syncing them to the control room, asking what comes next, building an item and accepting it.

## Supported agent tools

Hum is not tied to one model or one agent tool. The first release targets:

- [Claude Code](https://code.claude.com)
- [Codex CLI](https://developers.openai.com/codex)
- [OpenCode](https://opencode.ai)

A milestone is not done until it works in all three. Installation will go through each tool's own plugin system, so updating Hum is updating a plugin.

GitHub is the first control room: issues hold the work items, their status and the questions waiting on you.

## Roadmap

| Milestone | What it delivers |
|---|---|
| **M0: Foundations** | This repository, its license and its principles |
| **M1: Data model** | File formats for spec, plan, work item and evidence; the GitHub adapter; the agent-tool contract |
| **M2: One item end to end** | Spec, plan, build, review and QA commands, plus a read-only `next` command |
| **M3: Batch build** | Several items built in dependency order as stacked pull requests, with gates that rules can approve |
| **M4: Runner** | The same steps run headless, without anyone in the chat |
| **M5: Factory** | A queue across several specs, triggers, and guardrails learned from past runs |

## Contributing

Hum is early and changing fast. Issues and ideas are welcome. Please open an issue before writing a pull request. Read [CONTRIBUTING.md](CONTRIBUTING.md) first.

## License

[MIT](LICENSE)
