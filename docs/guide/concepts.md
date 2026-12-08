# How HalterX works

The ideas behind HalterX, for everyone on the team. Read it once before [install.md](install.md) and the guide for your role ([roles.md](roles.md)).

Parts marked **(planned)** are designed but not released yet.

## People and agents

A team has people in roles: PO, PM, BA, Dev (one of them also Tech Lead), QA, SM. Several people may share a role (for example two or three Devs, two or three QAs); each works on their own items.

Each person can run agents for their work. The plugin brings 7 agents:

| Agent | What it does | Usually run by |
|---|---|---|
| `harness:pm` | Takes requests, splits work, keeps item status, prepares acceptance reports. Writes no product code | PM |
| `harness:ba` | Restates the idea, asks about unclear points, writes the spec with acceptance criteria (`AC-xx`). Makes no product decisions | BA |
| `harness:architect` | Chooses the framework, the data model and boundaries; splits a story into small slices; scaffolds the skeleton | Tech Lead |
| `harness:dev` | Takes one slice, writes code and unit tests in its zone, fixes what the gate reports | Dev |
| `harness:qa` | Writes and runs checks that drive the real app like a user, collects evidence for each criterion | QA |
| `harness:reviewer` | Independent of whoever did the work: grades the evidence against each criterion, looks for loosened tests | Anyone who did not do the work, on a story; in CI **(planned)** |
| `harness:retro` | Records the PO's decisions at checkpoints and turns lessons into checks, tests or templates, with the PO's approval | PM |

An agent never works alone: the person who runs it **supervises** it, is named in each of its commits, and answers for what it does. People can also write code and documents themselves, alongside their agents.

## Zones: who may change what

Each role may change only some files. `.harness/config.json` holds two lists, both written by `/harness:init`:

- **Person zones** (`role_zones`): which roles may write each path, and which roles approve changes to it (CODEOWNERS is generated from this). The last matching zone decides.
- **Agent zones** (`edit_permissions`): which paths each agent may write.

The defaults:

| Path | People who write it | Agent that writes it |
|---|---|---|
| The code zone (proposed by `init` from your repository, for example `src/**`) | Dev, Tech Lead | `dev`, `architect` |
| `docs/requests/**` | PO, PM, BA | `pm` |
| `docs/prd/**` | BA | `ba` |
| `docs/architecture.md`, `docs/spike/**` | Anyone (no person zone by default) | `architect` |
| `tests/acceptance/**` | QA | `qa` |
| `.harness/work-items/*/evidence/**`, `manifest.json` | Anyone (no person zone by default) | `qa` |
| `.harness/team.json` | SM, PO | None |
| `.harness/config.json`, `.harness/run.mjs`, `.githooks/**`, `.claude/settings.json` | SM, Tech Lead | None |

A path in no person zone may be changed by anyone on the team. Every agent may also write proposals into its work item (`.harness/work-items/<item>/proposals/`). Change the zones in `config.json` through a change request approved by the SM and the Tech Lead.

## The gate

The gate is a set of checks that runs:

- **on each machine**, before every commit (`pre-commit`: the fast checks; `commit-msg`: the checks that read the message), through the hooks in `.githooks/`;
- **in CI**, on every merge request or pull request (all commits of the request, against its target branch), on every push to the default branch, and on a schedule for the claims ledger.

Red means the commit or the merge is refused. Each failure says which file, why, and how to fix it. Never bypass the hooks (`--no-verify`): CI runs the checks again on every commit of the request, and the platform blocks the merge. A few checks run only on machines (the table says which).

Run it yourself at any time: `node .harness/run.mjs gate` (fast) or `gate --full`.

| Check | What it refuses |
|---|---|
| K1 secret-scan | Secret values and common key patterns in files |
| K2 loosened-tests | Tests deleted, skipped or loosened without a stated reason |
| K3 doc-links | Links and paths in documents that point to nothing |
| K4 short-map | A missing `CLAUDE.md`, or one longer than 100 lines or 8 KB |
| K5 project-commands | Your project's lint, typecheck and test commands failing (on machines; in CI your own jobs run them) |
| K6 append-only-logs | Edited or deleted lines in logs that only grow (events, lessons, decisions) |
| K8 edit-permissions | A commit message without an `Agent:` line; an agent's commit outside that agent's zone. At commit time, on machines (T14 checks the zones again in CI) |
| K11 electron-setposition | In Electron apps, windows moved with `setPosition` instead of `setBounds` |
| K9 safe-settings | Dangerous commands allowed in `.claude/settings.json`, or permission-bypass mode |
| K12 accepted-evidence-frozen | Changes to the evidence of an accepted item |
| K14 machine-paths | Paths of someone's machine in committed files |
| T4 agent-supervisor | An agent's commit that does not name its supervisor and model, or is not made by that supervisor's agent account |
| T6 unique-ids | Two records with the same id after a merge |
| T8 role-permissions | A person's commit outside the zones of their roles |
| T9 claim-holder | Work on an item's branch by someone who does not hold the item (a warning on machines, red in CI); a request into `story/*` that does not come from `slice/`, `qa/` or `sync/`, or one from `wip/`; an edited or rewritten claims ledger |
| T10 project-layout | Files where the harness does not look for them (warnings only) |
| T12 codeowners-in-sync | A `CODEOWNERS` that differs from the one generated from the zones and `team.json` |
| T14 agent-zones | In CI, an agent's commit outside that agent's zone, with the zones read from the target branch (so a branch cannot widen its own agent's zone) |

A project can add its own checks in `.harness/checks/`.

## Commit messages

Every commit ends with an `Agent:` line as its last paragraph. A person's own commit ends with:

```
Agent: human
```

for example `git commit -m "Fix the total" -m "Agent: human"`. Make your own commits in your own terminal: the command-blocking hook refuses `Agent: human` from a Claude Code session, because an agent never signs as a person.

An agent commits with its supervisor's **agent account** (for example `dev-2-agent`), signed with that account's key, and ends each message with these lines:

```
Agent: dev
On-behalf-of: dev-2
Model: anthropic/claude-sonnet-5-5
Story: ABC-101
```

T4 checks that the supervisor is on the team, that the commit comes from that person's agent account, and that the model is named. The runner sets all of this up for the agent; nobody types it by hand.

## The claims ledger

Work is split into **items**. An item is a part of a story (the story key comes from your tracker, for example `ABC-101`):

| Item | What it is | Its branch |
|---|---|---|
| `ABC-101/ba` | The spec of the story | `prd/ABC-101` |
| `ABC-101/arch` | The architecture and the plan of slices | `arch/ABC-101` |
| `ABC-101/s1`, `s2`… | A slice of code | `slice/ABC-101-s1` |
| `ABC-101/qa` | Acceptance tests and evidence | `qa/ABC-101` |
| `ABC-101/spike` | A question to answer before deciding | `spike/ABC-101` |

Before working on an item, a person **claims** it. The ledger is the branch `harness/claims` of the repository: one line per claim or release, added by a push. Claiming is that push, so if two people claim the same item, the second push loses and is told who holds it.

```
/harness:claim ABC-101/s1                 claim an item
/harness:claim status                     who holds what
/harness:claim release ABC-101/s1         release an item you hold
```

T9 checks, on every change request, that each commit on an item's branch comes from the person holding the item (or that person's agent). The ledger is also checked from its first line in every change request, on the default branch and on a schedule: an edited or rewritten line turns CI red. Only the SM may release someone else's item, with a reason; the command for it and transfers between people are **(planned)**.

## Branches

```
main ◄── prd/ABC-101         the spec, merged early
     ◄── arch/ABC-101        the architecture and the slice plan
     ◄── spike/ABC-101       the answer to a question
     ◄── story/ABC-101       the code of the story, accepted as a whole
              ◄── slice/ABC-101-s1   one person holds each slice
              ◄── slice/ABC-101-s2
              ◄── qa/ABC-101         acceptance tests and evidence
```

- Nobody pushes straight to `main` or `story/*`: changes arrive through merge requests or pull requests.
- A story with a single slice skips the story branch: the slice merges into `main`.
- Branches that belong to no item: `config/<name>` (team and harness settings), `wip/<id>/<name>` (trying things before claiming; never merged into `main` or a story).
- `harness/claims` holds only the ledger. Members push to it; nobody force-pushes or deletes it.

The platform enforces these rules with protected branches (GitLab) or rulesets (GitHub): see [gitlab.md](gitlab.md) and [github.md](github.md). Automatic sync branches from `main` into long-lived story branches are **(planned)**.

## Supervised agent runs

Agents run only through the runner:

```
/harness:run dev ABC-101/s1 --prompt "implement the form validation of AC-03"
```

The runner refuses before starting when the clone is not set up, you have no agent account, you do not hold the item, the same agent already runs on that item, another writing agent runs in the same folder, or git's index lock is there (the runner never deletes it). Otherwise it starts an interactive Claude Code session for that agent, with its own git identity and Code Mode, and records the run in the project.

On Windows, `/harness:run` opens the session in a new Windows Terminal tab. On macOS and Linux, run it in a terminal of your own instead, at the repository root: `node .harness/run.mjs run dev ABC-101/s1 --prompt "…"`. You watch the session, press Esc and type at any time.

The session closes by itself 20 seconds after a report ending with `[harness:done]`, and 5 minutes after any finished turn when nobody types, unless you typed after it. Change the delays in `.harness/config.json` (`agent_run.auto_close_done_seconds`, `agent_run.auto_close_seconds`; 0 never closes).

A **command-blocking hook** runs before every command an agent (or a person's Claude Code session) runs in the project: it refuses dangerous ones, such as force pushes, skipping the gate, throwing away uncommitted changes, reading secrets files, deploying to production, editing git's configuration or the files only people may change, and starting a harness agent as a subagent instead of through the runner.

## Commands

In Claude Code, the plugin's commands; in a terminal, the launcher at the repository root:

| In Claude Code | In a terminal |
|---|---|
| `/harness:init …` | `node <HalterX clone>/core/cli.mjs init …` (the launcher does not exist yet) |
| `/harness:setup` | `node .harness/run.mjs setup` |
| `/harness:claim ABC-101/s1` | `node .harness/run.mjs claim ABC-101/s1` |
| `/harness:claim status`, `/harness:claim release ABC-101/s1` | `node .harness/run.mjs status`, `node .harness/run.mjs release ABC-101/s1` |
| `/harness:run dev ABC-101/s1` | `node .harness/run.mjs run dev ABC-101/s1` |
| `/harness:platform-check` | `node .harness/run.mjs platform-check` |
| | `node .harness/run.mjs gate [--full]`, `node .harness/run.mjs codeowners --write` |

## Autonomy

How much agents do without being started by a person grows with the team's measured results, lane by lane, and drops again after an incident. This release has **level 1** only: a person starts each agent and supervises it. Agents that chain on a shared runner (level 2) and overnight work (level 3) are **(planned)**.
