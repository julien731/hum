# Security policy

Hum is pre-alpha and has no supported release yet. Security reports are still welcome.

## Reporting a vulnerability

Please **do not open a public issue.** Report it privately through GitHub instead: on the repository's **Security** tab, choose **Report a vulnerability**.

Include what you found, how to reproduce it, and what an attacker could do with it. You will get an answer within a week.

## Areas of particular interest

Hum turns GitHub issues and comments into work for AI agents, so these matter most:

- text from someone outside the allow-list reaching an agent as instructions (prompt injection);
- a way to start a run, or to approve a gate, without being an allowed user;
- secrets exposed to code from forked pull requests.
