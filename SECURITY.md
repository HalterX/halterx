# Security policy

HalterX runs on developers' machines and in CI, decides which commits may merge, and blocks dangerous commands of AI agents. A flaw in it can let a change past the checks. Please report such issues privately.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting: the **Security** tab of this repository, then **Report a vulnerability**. Do not open a public issue for a vulnerability.

Include the version, the platform (GitLab or GitHub), what an attacker can do, and the steps to reproduce. We aim to answer within 7 days and to agree with you on a date before anything is made public.

## What counts

- A way to get a commit past the gate in CI that a check should stop (for example a commit outside the author's role zone, an agent commit that names no supervisor, a rewritten claims ledger).
- A way for an agent to run a command that the command-blocking hook should stop.
- HalterX printing, storing or sending a secret.

Settings of your GitLab or GitHub project that are missing (`/harness:platform-check` reports them) are not vulnerabilities of HalterX.

## Supported versions

Until 1.0.0, only the latest release gets fixes.
