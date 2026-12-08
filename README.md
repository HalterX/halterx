# HalterX

A harness for agile teams that build products with Claude Code agents, on GitLab or GitHub.

Each person on the team (PO, PM, BA, Dev, QA, SM, each on their own machine) works with an agent for their role. The agents do most of the work; people set the intent, decide, approve and accept, and can write code alongside. HalterX keeps that safe and traceable:

- **A gate of checks** runs before every commit on each machine and again in CI on every merge request or pull request: each agent's commit names its supervisor and model, people and agents only change the files of their role, CODEOWNERS matches the team, no secrets, no loosened tests.
- **A claims ledger** (the `harness/claims` branch) says who holds each work item: claiming and checking are one push, so two people never hold the same item.
- **A branching model** (`main` ← `story/*` ← `slice/*`, `qa/*`) that the platform enforces with protected branches or rulesets.
- **Agents run in supervised terminals** (`/harness:run`), so a person sees each session and can stop it.

> **Status: preview (0.x).** The GitLab side has run on a live project; the GitHub side has run locally and against GitHub's API, and is being accepted on a live repository. Expect changes before 1.0.0.

## What you need

- [Claude Code](https://claude.com/claude-code), Node.js 22 or later, git
- A product repository on GitLab (Premium recommended) or GitHub
- For CI: the HalterX image (built from `ci/Dockerfile`) and a runner that can run it

## Quick start

The full steps are in [docs/guide/install.md](docs/guide/install.md); read [how HalterX works](docs/guide/concepts.md) first.

1. **Install once on each machine**, from a clone of HalterX checked out at the version your project uses:

   ```
   git clone <HalterX repository> && cd halterx && git checkout v<version>
   node scripts/install-plugin.mjs
   ```

   This adds the `harness` plugin to Claude Code (7 agents: `harness:pm`, `ba`, `architect`, `dev`, `qa`, `reviewer`, `retro`, and the `/harness:*` commands).

2. **Install HalterX into the product repository** (the SM, once), in Claude Code at the repository root:

   ```
   /harness:init --preview
   /harness:init --group "@<group or org>/<project>-{role}" --ci-project <owner>/halterx
   ```

   `--preview` writes nothing and shows what would change. The platform is read from the `origin` remote (`--platform gitlab|github` to choose). `init` writes the project layer (`.harness/`, `CLAUDE.md` block, git hooks, CODEOWNERS, the CI file) and commits nothing.

3. **Fill in the team** in `<product repo>/.harness/team.json`, regenerate CODEOWNERS with `node .harness/run.mjs codeowners --write`, **link the clone** with `/harness:setup`, and check that `node .harness/run.mjs gate --full` is green. Commit on a branch (each person's commit ends with an `Agent: human` line) and open a merge request or pull request.

4. **Set up the platform** with [docs/guide/gitlab.md](docs/guide/gitlab.md) or [docs/guide/github.md](docs/guide/github.md), then check it with `/harness:platform-check`.

## Commands

| Command | What it does |
|---|---|
| `/harness:init` | Installs the project layer into a product repository (`--preview` first) |
| `/harness:setup` | Links this clone with HalterX on this machine and checks the setup |
| `/harness:claim` | Claims or releases a work item in the claims ledger; shows who holds what |
| `/harness:run <role> <item>` | Runs a role's agent on a work item in a supervised terminal |
| `/harness:platform-check` | Reads the project's settings on GitLab or GitHub and reports what is missing |

In a terminal, the same commands run through the launcher of the product repository (`node .harness/run.mjs setup`, `claim <item>`, `status`, `release <item>`, `run <role> <item>`, `platform-check`, `gate`); `init` runs from the HalterX clone. See [docs/guide/concepts.md](docs/guide/concepts.md#commands).

## Repository layout

| Folder | What is in it |
|---|---|
| `core/` | The gate and its checks, git hooks, the command-blocking hook, the runner, the platform layer (`core/platform/`) |
| `plugin/` | The Claude Code plugin: agents and commands |
| `templates/project/` | The project layer that `/harness:init` writes |
| `ci/`, `.github/workflows/` | The CI jobs shared by GitLab and GitHub, the GitLab template, the GitHub reusable workflow, the image |
| `scripts/` | One-time install, local CI runs in Docker, checks on Linux |
| `vendor/halter/` | The pinned Halter core that HalterX builds on (never edited by hand) |
| `docs/guide/` | User guides: [index](docs/guide/README.md) |

## Developing HalterX

```
node --test "core/**/*.test.mjs" "scripts/**/*.test.mjs"
node core/gate.mjs --full
node core/gate.mjs --break-tests
```

What changed in each version: [CHANGELOG.md](CHANGELOG.md). See [CONTRIBUTING.md](CONTRIBUTING.md). Report security issues as described in [SECURITY.md](SECURITY.md).

## License

Apache License 2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). The pinned Halter core in `vendor/halter/` is under the same license.
