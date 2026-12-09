# Changelog

What changes in each HalterX version, and what a project must do to upgrade ([how to upgrade](docs/guide/install.md#upgrading)).

Versions follow `MAJOR.MINOR.PATCH`. Until 1.0.0 every version is a preview: a minor version (0.5 → 0.6) may change how projects are set up, and this file says what to do; a patch version (0.5.0 → 0.5.1) only fixes. 1.0.0 will be the first version meant for teams' daily work.

## 0.5.4

- HalterX's own CI runs the tests of the pinned Halter core with the temporary folder at its real path, so the macOS run no longer fails on paths under `/var` (a link to `/private/var`). Nothing changes in how HalterX works in a project.
- **Upgrading from 0.5.3:** optional; to upgrade, update the version in `.harness/config.json` and in the CI file.

## 0.5.3

- A folder that Claude Code trusts through a link (or by its real path) now counts as trusted whichever path the runner and `/harness:setup` use, so they no longer warn that the agent's session will ask "Do you trust the files in this folder?" when it will not (macOS).
- **Upgrading from 0.5.2:** update the version in `.harness/config.json` and in the CI file. Nothing else changes.

## 0.5.2

- A project folder reached through a link (a junction on Windows; on macOS the temporary folders under `/var`, a link to `/private/var`) is now one folder for the runner: one Claude profile file, and the rule of one writing agent per working folder holds whichever path a run was started from.
- **Upgrading from 0.5.1:** update the version in `.harness/config.json` and in the CI file. Nothing else changes.

## 0.5.1

- The pinned Halter core now carries its Apache License 2.0 text (`vendor/halter/LICENSE`); the core itself is unchanged.
- On GitHub, the HalterX image `ghcr.io/<owner>/halterx:v<version>` is built and pushed by the HalterX repository itself when a version is tagged (`.github/workflows/release.yml`), after HalterX's own checks pass. A fork of HalterX gets its image the same way.
- Messages of the core checks now name what a HalterX project has: `commands.test`, `commands.test_files` and `commands.test_fast` (K5), `Agent: <role>` and `Agent: human` (K8), proposals in `.harness/work-items/<item>/proposals/`, `.harness/run.mjs` and `ignore_by_check` (K14), and who changes `.harness/config.json` (the Tech Lead, through a merge request or pull request).
- The public repository grows by one tagged commit per release; its history is never rewritten, so forks and open pull requests keep working ([contributing](CONTRIBUTING.md)).
- **Upgrading from 0.5.0:** update the version in `.harness/config.json` and in the CI file. Nothing else changes.

## 0.5.0

**GitHub, alongside GitLab**
- Product repositories can live on GitHub: a reusable workflow (`.github/workflows/halterx.yml`) runs the same three jobs as the GitLab template (the gate on each pull request, the default branch after each push, the claims ledger on a schedule).
- `/harness:init --platform gitlab|github`: the platform is read from the `origin` remote when not given, written to `.harness/config.json` (`platform`), and picks the CI file and the words of every message (merge request or pull request, group or team).
- `/harness:platform-check` reads the project's settings on GitLab or GitHub with your own login and reports each missing one with its fix: protected branches or rulesets, required pipeline, signed commits, code owner approval, approval rules, CODEOWNERS owners, the claims schedule. It reads only.
- Setup guides in English: [docs/guide/gitlab.md](docs/guide/gitlab.md), [docs/guide/github.md](docs/guide/github.md).

**Checks**
- New check T14 agent-zones: in CI, every agent commit of a merge request or pull request must stay inside that agent's zone (`edit_permissions`, read from the target branch). Until now the agents' zones were checked only at commit time on the machine (K8), so a commit pushed with `--no-verify` was never checked again.

**Open source**
- Apache License 2.0, with the pinned Halter core under the same license.
- User guides in English: [installing](docs/guide/install.md), [how HalterX works](docs/guide/concepts.md), [role by role](docs/guide/roles.md).
- CI of HalterX itself on Linux, macOS and Windows.

**Upgrading from 0.4.x:** nothing to change on GitLab. T14 may turn a merge request red if an agent commit in it leaves its zone: move that change into a commit by the zone's owner. A project without `platform` in `.harness/config.json` is a GitLab project. Update the version in `.harness/config.json` and in the CI file as usual.

## 0.4.2

- `/harness:init` adds the git hooks to the index as executable files; `/harness:setup` warns when a hook is committed without the executable bit, with the command that fixes it.
- **Upgrading:** a project installed on Windows with 0.4.1 or earlier commits its hooks once more with `git add --chmod=+x .githooks`, in one change request for the whole team.

## 0.4.1

- The claims ledger is checked from its first line in every merge request and in every run on the default branch, and by a scheduled job: a push to the ledger branch starts no pipeline, since that branch holds no CI file.
- **Upgrading:** create a pipeline schedule on the default branch (for example every hour) for the `halterx:claims` job.

## 0.4.0

- GitLab CI template with three jobs (the gate on each merge request, the default branch after each push, the claims ledger), the CI image, and `scripts/ci-local.mjs` to run the jobs in Docker on your machine.
- `/harness:init --ci-project <group>/halterx` writes the HalterX block of `.gitlab-ci.yml`.

## 0.3.0

- `/harness:run <role> <item>`: each agent runs in a supervised terminal session with Code Mode, signs its commits with its supervisor's agent account and closes itself after its final report.

## 0.2.0

- Everything HalterX writes into a project or prints is in English.

## 0.1.0

- First internal version: the gate with the team checks, the claims ledger and `/harness:claim`, the plugin with 7 agents, `/harness:init`, `/harness:setup`, the command-blocking hook.
