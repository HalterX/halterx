# Setting up a GitHub repository for HalterX

For the SM (and the Tech Lead) when a product repository on GitHub starts using HalterX. When you are done, every pull request and every push to the default branch runs the HalterX gate, a red gate blocks the merge, and GitHub itself refuses what HalterX forbids (pushing straight to the default branch, rewriting the claims ledger, commits GitHub does not show as Verified).

> **Preview.** The GitHub jobs have been run in Docker with GitHub's variables and event file (section 7), and `/harness:platform-check` has been run against GitHub's API; a full run on a live repository is still to come. Report anything that differs.

The GitLab version of this guide is [gitlab.md](gitlab.md).

## 1. What you need first

| What | Who | Notes |
|---|---|---|
| The HalterX repository on GitHub, with the tag of the version the project pins (for example `v0.5.4`) | HalterX maintainer | Projects call its reusable workflow `.github/workflows/halterx.yml` at that tag. A project can call it if the HalterX repository is public, or private in the same organization with **Settings > Actions > General > Access** allowing it |
| The HalterX image on `ghcr.io`, public | HalterX maintainer | The workflow pulls `ghcr.io/<owner>/halterx:v<version>` without credentials (section 2) |
| An organization, if roles are teams | SM | CODEOWNERS names teams (`@org/team`); a personal repository can only name people |
| GitHub Actions enabled on the repository | SM | **Settings > Actions > General** |
| `gh`, logged in with the `read:org` scope (`gh auth login`, then `gh auth refresh -s read:org`) | SM | For `/harness:platform-check` (section 6) |

## 2. Build and push the HalterX image (once per version)

In the HalterX repository, the `Release image` workflow (`.github/workflows/release.yml`) does this when a tag `v<version>` is pushed: it checks that the tag matches `plugin/.claude-plugin/plugin.json`, runs HalterX's own checks, then builds and pushes `ghcr.io/<owner>/halterx:v<version>`. A copy of HalterX kept in your own organization (a fork) gets its image the same way, from its own tags.

To build it by hand instead, on a machine with Docker, in a clean clone of the HalterX repository (`git status` empty), logged in to `ghcr.io` with a token that has the `write:packages` scope:

```
git checkout v0.5.4
docker build --target release -f ci/Dockerfile -t ghcr.io/<owner>/halterx:v0.5.4 .
docker push ghcr.io/<owner>/halterx:v0.5.4
```

- Write `<owner>` in lower case: image names are lower case.
- After the first image, make the package public once (**the package's settings > Change visibility**); later versions keep that setting. The image holds only what HalterX runs, no secrets.
- Build from the folder, as above, so `.dockerignore` applies.

## 3. Add the HalterX workflow to the project

Run `/harness:init` with the path of the HalterX repository:

```
/harness:init --group "@<org>/<project>-{role}" --platform github --ci-project <owner>/halterx
```

With an `origin` remote on github.com, `--platform github` is found by itself. `init` writes `.github/workflows/halterx.yml`:

```yaml
name: HalterX
on:
  pull_request:
  push:
    branches: [main]
  schedule:
    - cron: "17 * * * *"
permissions:
  contents: read
jobs:
  halterx:
    uses: <owner>/halterx/.github/workflows/halterx.yml@v0.5.4
    with:
      image: ghcr.io/<owner>/halterx:v0.5.4
```

- The branch under `push` is the remote's default branch when `init` runs (else `main`): change it if yours is another.
- Without `--ci-project` the file holds `CHANGE-ME/halterx` twice: replace both before the first run.
- Keep the project's own jobs (build, lint, tests) in other workflow files. HalterX does not run the project's commands (check K5).
- If the file already exists, `init` leaves it alone and prints the workflow to compare.

## 4. The three HalterX jobs

| Job (check name) | Runs on | Checks |
|---|---|---|
| `halterx / gate` | Pull requests | The full gate against the target branch: each commit of the pull request (T4 agent identity, T8 role zones), who holds the work and the branch rules (T9), CODEOWNERS matching `team.json` (T12), the core checks; then the claims ledger |
| `halterx / main` | Pushes to the default branch | The same, against the branch head before the push: a safety net after a merge |
| `halterx / claims` | The schedule in the workflow | The whole claims ledger (T9) |

- The gate checks out the pull request's own head, not the merge commit GitHub makes for it: that merge commit belongs to nobody in `team.json`.
- Before the gate, a job compares the HalterX version in the image with the version pinned in `.harness/config.json`. If they differ, it stops with exit code 2 and says what to change.
- A push to `harness/claims` starts no run: the ledger branch holds no workflow. That is why pull requests, the default branch and the schedule all check the ledger.
- GitHub turns off scheduled workflows in a public repository after 60 days without activity. Turn it back on in the **Actions** tab if that happens.

## 5. Settings on GitHub

Use **rulesets** (**Settings > Rules > Rulesets > New ruleset > New branch ruleset**, Enforcement status: Active, bypass list empty). `/harness:platform-check` reads rulesets for every branch; classic branch protection only for the default branch, and only with admin rights.

| Rule | Ruleset | Rules to turn on |
|---|---|---|
| `branch-default`, `merge-on-green`, `code-owner-approval`, `approval-rules` | Target: the default branch | Restrict deletions; Block force pushes; Require a pull request before merging, with Require review from Code Owners and Require approval of the most recent reviewable push; Require status checks to pass, with `halterx / gate` (it appears in the list after the workflow has run once) |
| `branch-story` | Target: `story/*` | Block force pushes; Require a pull request before merging |
| `branch-slice`, `branch-qa` | Target: `slice/*`, `qa/*` | Block force pushes |
| `branch-claims` | Target: `harness/claims` | Restrict deletions; Block force pushes. **No** pull request rule and **no** Restrict updates: members claim work by pushing to it |
| `signed-commits` | All five targets above (one ruleset can target them all) | Require signed commits |
| `owners` | (not a ruleset) | One team per role, named by `codeowners.group` in `.harness/config.json` (for example `@org/calc-{role}`); add its people; give it Write access (**Settings > Collaborators and teams**) |
| `claims-schedule` | (not a ruleset) | The `schedule:` block of `.github/workflows/halterx.yml` |
| `ci-file` | (not a ruleset) | `.github/workflows/halterx.yml` on the default branch calls the HalterX workflow (section 3) |

Notes:
- **Signed commits:** GitHub accepts only commits it shows as **Verified**. Each person and each agent account registers its SSH key as a *signing* key on its own GitHub account (**Settings > SSH and GPG keys > New SSH key**, key type: Signing Key), and commits with an email verified on that account. So the emails in `.harness/team.json` must be those verified emails. GitHub has no rule like GitLab's "author is a member"; a Verified signature ties each commit to an account.
- Authors can never approve their own pull request on GitHub; "the most recent reviewable push" covers someone who added commits.
- **Plans:** rulesets (pull requests, status checks, signed commits, code owner review) are free on public repositories; private repositories need GitHub Pro, Team or Enterprise. Without them HalterX's checks still go red, but GitHub does not stop the merge.

## 6. Check the settings

In the product repository, with `gh` logged in:

```
node .harness/run.mjs platform-check
```

or `/harness:platform-check` in Claude Code. It only reads. Each `✓` rule is in place, each `✗` rule is missing with its fix, and each `?` rule could not be read with your rights (teams need the `read:org` scope; classic branch protection needs admin rights). Exit code 1 means a rule is missing. For GitHub Enterprise Server, `--host` and `--repo` override what the `origin` remote gives.

## 7. Try the jobs on your machine first

On a machine with Docker, in a clone of the HalterX repository:

```
node scripts/ci-local.mjs change-request --platform github --remote <bare repo of the project> --source <branch> [--target main]
node scripts/ci-local.mjs main   --platform github --remote <bare repo> --before <commit before the push>
node scripts/ci-local.mjs claims --platform github --remote <bare repo>
```

The script builds the image from your HalterX clone, clones the remote into a container, sets GitHub's `GITHUB_*` variables, writes the event file, and runs the job.

## 8. Upgrading HalterX

One pull request changes three places together: `harness.version` in `.harness/config.json`, and the `@v` ref and the image tag in `.github/workflows/halterx.yml`. If one is missed, the jobs stop with exit code 2. Push the new version's image first (section 2).
