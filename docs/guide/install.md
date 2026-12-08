# Installing HalterX

For the SM, who installs HalterX into a product repository once, and for everyone on the team, who installs it on their own machine. When you are done, each person's commits pass the HalterX gate on their machine, each merge request or pull request passes it again in CI, and each person can run their role's agent in a supervised terminal.

> **Preview (0.x).** What this guide describes has run on a live GitLab project and, for GitHub, locally and against GitHub's API. Report anything that differs.

## What you need

| What | Notes |
|---|---|
| [Claude Code](https://claude.com/claude-code), signed in, with the `claude` command on the PATH | Each person, on their own machine |
| Node.js 22 or later, git | Windows, macOS or Linux. On Windows, agents open in Windows Terminal tabs |
| A product repository on GitLab or GitHub | GitLab Premium, or a GitHub plan with rulesets, lets the platform itself block what HalterX forbids ([gitlab.md](gitlab.md), [github.md](github.md)) |
| One account per person, and one agent account per person | The agent account signs the commits of the agents that person supervises (see [concepts.md](concepts.md#commit-messages)) |
| Commit signing with SSH keys | Each person signs their own commits; each agent account has its own signing key. Register each key on the platform as a signing key |
| `glab` (GitLab) or `gh` (GitHub), logged in | Only for `/harness:platform-check`, which reads the project's settings with your login |

## Versions

HalterX is released with tags (`v0.5.1`). A product repository **pins** one version in `.harness/config.json` (`harness.version`), and everything must match it: the HalterX clone on each machine, the plugin, the CI file and the CI image. `/harness:setup` reports a clone on another version.

Until 1.0.0, versions are previews: a minor version (0.5 → 0.6) may change how projects are set up; the [changelog](../../CHANGELOG.md) says what to do. GitHub support and `/harness:platform-check` need 0.5.0 or later: versions 0.4.x work on GitLab only.

## 1. Install on each machine (everyone, once per version)

Clone HalterX and check out the tag your project pins:

```
git clone <HalterX repository> halterx
cd halterx
git checkout v<version>
node scripts/install-plugin.mjs
```

The install script:

- records where this clone is (`~/.halterx/home`; the environment variable `HALTERX_HOME` wins over it);
- adds the clone as the Claude Code marketplace `halterx` and installs or updates the plugin `harness@halterx` for your user: 7 agents (`harness:pm`, `ba`, `architect`, `dev`, `qa`, `reviewer`, `retro`) and the `/harness:*` commands.

Restart Claude Code afterwards so it loads the plugin.

## 2. Install into the product repository (the SM, once)

In Claude Code, at the root of the product repository, on an up-to-date default branch:

```
/harness:init --preview
```

The preview writes nothing. It shows which platform it found (from the `origin` remote), the files it would write, the commands it guessed (your test command), the project's own AI rules and Claude Code agents, the proposed code zone, and what is in the way. Then:

```
/harness:init --group "@<group or org>/<project>-{role}" --ci-project <owner>/halterx
```

- `--group` is the name pattern of each role's GitLab group or GitHub team; `{role}` becomes `po`, `pm`, `ba`, `dev`, `tech-lead`, `qa`, `sm`. CODEOWNERS names them.
- `--ci-project` is the path of the HalterX repository on your platform. Left out, the CI file holds a placeholder to fill in.
- `--platform gitlab|github` when the remote does not say it.

`init` writes the project layer and commits nothing:

| File | What it is |
|---|---|
| `.harness/config.json` | The pinned version, the platform, the zones of each role (who may change which files), the project's commands |
| `.harness/team.json` | Who is on the team; at first only you, the SM |
| `.harness/run.mjs` | The launcher: the commands run as `node .harness/run.mjs <command>` (see [concepts.md](concepts.md#commands)) |
| `.harness/version.json` | The installed version and a fingerprint of each file the harness wrote, for upgrades |
| `.githooks/` | The pre-commit and commit-msg hooks that run the gate; any old hook of yours still runs first |
| `CLAUDE.md` | The harness block, added to your own `CLAUDE.md` if you have one |
| `.claude/settings.json` | Turns the `harness@halterx` plugin on for the project |
| `CODEOWNERS` | Generated from the zones, the group pattern and `team.json`; never edit it by hand (the check T12 compares it) |
| `.gitlab-ci.yml` or `.github/workflows/halterx.yml` | The HalterX jobs at the pinned tag. A project that already has the file keeps it: `init` prints what to add |
| `.gitignore`, `.gitattributes` | HalterX's lines, merged into yours (local files of each machine are never committed; line endings) |
| `.harness/lessons.jsonl`, `.harness/costs.jsonl` | Empty logs that only grow |
| `docs/requests/`, `docs/prd/`, `docs/decisions/`, `tests/acceptance/`, `.harness/work-items/`, `.harness/sprints/` | Empty folders (with a `.gitkeep` file) where the roles' work goes |
| `docs/requests/R-000-existing-ai-rules.md` | Only in a repository that already has code: a draft request listing the project's own AI rules and tools, to review |

`init` stops before writing anything when the folder is not a git repository, the harness is already installed, `--group` is missing, the project sets its own `core.hooksPath`, the merged `CLAUDE.md` would be too long, or git has no `user.email`.

## 3. Fill in the team

Add each person to `.harness/team.json`:

```json
{
  "members": [
    { "id": "sm-1", "roles": ["sm"], "git_email": ["sm-1@example.com"] },
    { "id": "dev-1", "roles": ["dev", "tech-lead"], "git_email": ["dev-1@example.com"], "agent_git_email": ["dev-1-agent@example.com"] },
    { "id": "qa-1", "roles": ["qa"], "git_email": ["qa-1@example.com"], "agent_git_email": ["qa-1-agent@example.com"] }
  ],
  "service_accounts": { "harness-ci": { "git_email": ["harness-ci@example.com"] } },
  "wip_per_person": { "default": 4 }
}
```

- `id`: a short name made of lowercase letters, digits and `-`. Use role names (`dev-2`), not people's names.
- `roles`: `po`, `pm`, `ba`, `dev`, `tech-lead`, `dev-infra`, `qa`, `sm`. One person may hold several.
- `git_email`: the emails of the person's own commits. Use the email of their GitLab or GitHub account from the start: changing it later takes a separate change request.
- `agent_git_email`: the person's agent account. Without it the person cannot run agents.

Then regenerate `CODEOWNERS`, which has a line for each role on the team (do it again after every change to `team.json` or the zones):

```
node .harness/run.mjs codeowners --write
```

The checks read the **committed** `team.json` of the target branch: a commit cannot give its own author a role.

## 4. Link each clone (everyone)

After cloning the product repository, and again after changing the HalterX version, in Claude Code at the repository root:

```
/harness:setup
```

It links the clone with HalterX on this machine (files that are never committed), turns on the git hooks and the command-blocking hook, then checks each item and prints ✓, ! or ✗: your git email is in `team.json`, commit signing for you and for your agent account (`git config halterx.agentSigningKey <key>`), HalterX on this machine is the pinned version, no personal setting fights the harness (aliases with `--no-verify`, personal hooks that commit or push), the clone is clean and up to date.

Then check that the gate is green:

```
node .harness/run.mjs gate --full
```

## 5. Commit the layer (the SM)

On a branch named `config/harness-init`, commit what `init` wrote, from your own terminal, with `Agent: human` as the last paragraph of the message (every person's commit ends this way: see [concepts.md](concepts.md#commit-messages)):

```
git switch -c config/harness-init
git add -A
git commit -m "Install HalterX" -m "Agent: human"
```

Open a merge request or pull request. Once it is merged, everyone pulls and runs `/harness:setup`.

## 6. Set up the platform (the SM, with the Tech Lead)

Follow [gitlab.md](gitlab.md) or [github.md](github.md): the CI image, protected branches or rulesets, required pipeline, signed commits, code owner approval, the scheduled check of the claims ledger. Then check the settings:

```
/harness:platform-check
```

## Upgrading

Upgrading is a change request like any other, by the SM:

1. Read the [changelog](../../CHANGELOG.md) from your version to the new one.
2. On each machine, check out the new tag in the HalterX clone and run `node scripts/install-plugin.mjs` again.
3. In the product repository, change `harness.version` in `.harness/config.json` and the version in the CI file (the tag and the image), commit on a `config/` branch, open a change request.
4. After the merge, everyone runs `/harness:setup`.

A command that does this for you (`/harness:upgrade`) is planned.

## Removing HalterX

Remove the project layer files listed in step 2 and the harness block of `CLAUDE.md` through a change request. In each clone, run `git config --unset core.hooksPath` and remove the local files of `/harness:setup` (`.harness/*.local`, the harness hooks in `.claude/settings.local.json`). Remove the plugin with Claude Code's `/plugin` command.
