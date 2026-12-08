# Setting up a GitLab project for HalterX

For the SM (and the Tech Lead) when a product repository on GitLab starts using HalterX. When you are done, every merge request and every push to the default branch runs the HalterX gate, a red gate blocks the merge, and GitLab itself refuses what HalterX forbids (pushing straight to `main`, rewriting the claims ledger, unsigned commits).

Works on gitlab.com and on self-managed GitLab. The GitHub version of this guide is [github.md](github.md).

## 1. What you need first

| What | Who | Notes |
|---|---|---|
| The HalterX repository on your GitLab, with the tag of the version the project pins (for example `v0.5.1`) | HalterX maintainer | Projects `include` the CI template from it |
| Container Registry enabled on the HalterX repository | HalterX maintainer | The HalterX image lives there |
| A Linux runner with the Docker executor | Infrastructure | HalterX jobs only need Node and git, both in the image. On gitlab.com, shared runners need a verified account; a group runner does not |
| Read access to the HalterX repository for whoever runs pipelines | SM | GitLab reads the `include` file with the rights of the person running the pipeline (checked with Owner rights; Developer rights not yet checked) |
| `glab`, logged in (`glab auth login`) | SM | For `/harness:platform-check` (section 6) |

## 2. Build and push the HalterX image (once per version)

The HalterX maintainer does this on a machine with Docker, in a clean clone of the HalterX repository (`git status` empty):

```
git checkout v0.5.1
docker login <registry>
docker build --target release -f ci/Dockerfile -t <registry>/<group>/halterx:v0.5.1 .
docker push <registry>/<group>/halterx:v0.5.1
```

- `<registry>` is shown on **Deploy > Container Registry** of the HalterX repository. Write the path in lower case.
- The image holds only what HalterX runs (`core/`, `ci/`, `vendor/`, `templates/`, `plugin/`, `scripts/`). `.dockerignore` keeps secret files and `node_modules` out.
- Build from the folder, as above. Do not pipe a tar archive into `docker build -`: Docker then ignores `.dockerignore`.
- If the HalterX repository is private, open its **Settings > CI/CD > Job token permissions** and add each product project to the allowlist. Without this, jobs stop at the image pull with `pull access denied`. With `glab`: `glab api -X POST projects/<HalterX project id>/job_token_scope/allowlist -f target_project_id=<product project id>`.

## 3. Add the HalterX jobs to the project

**A project installing HalterX:** run `/harness:init` with the path of the HalterX repository:

```
/harness:init --group "@<group>/<project>-{role}" --platform gitlab --ci-project <group>/halterx
```

`init` writes `.gitlab-ci.yml` with the HalterX block: the `HALTERX_IMAGE` variable and the `include` of `ci/project.gitlab-ci.yml` at the pinned tag. Without `--ci-project` the file holds `CHANGE-ME/halterx`: replace both occurrences before the first pipeline.

**A project that already has `.gitlab-ci.yml`:** `init` leaves it alone and prints the block. Paste it at the top of the file and keep the `# halterx:begin` and `# halterx:end` lines (upgrades find the block by them):

```yaml
# halterx:begin (HalterX block: /harness:upgrade rewrites the version here)
variables:
  HALTERX_IMAGE: "$CI_REGISTRY/<group>/halterx:v0.5.1"

include:
  - project: "<group>/halterx"
    ref: "v0.5.1"
    file: "/ci/project.gitlab-ci.yml"
# halterx:end
```

GitLab sets `$CI_REGISTRY`; runners expand it inside `HALTERX_IMAGE`.

## 4. The three HalterX jobs

| Job | Runs on | Checks |
|---|---|---|
| `halterx:gate` | Merge request pipelines | The full gate against the target branch: each commit of the merge request (T4 agent identity, T8 role zones), who holds the work and the branch rules (T9), CODEOWNERS matching `team.json` (T12), the core checks; then the claims ledger |
| `halterx:main` | Pushes to the default branch | The same, against the branch head before the push: a safety net after a merge |
| `halterx:claims` | A pipeline schedule on the default branch (section 5) | The whole claims ledger (T9): every line follows the rules of who may write what |

- HalterX jobs do **not** run the project's tests (check K5). Tests, lint and build run in the project's own jobs, with the project's tool image. "Pipelines must succeed" blocks the merge when any job is red.
- Before the gate, a job compares the HalterX version in the image with the version pinned in `.harness/config.json`. If they differ, the job stops with exit code 2 and says what to change.
- Exit codes: 0 green; 1 red (the report gives file, reason and fix); 2 the job could not run (missing variable, version mismatch, branch not fetched).

A push to `harness/claims` starts no pipeline: the ledger branch holds only `claims.jsonl`, no `.gitlab-ci.yml`. That is why merge request, default-branch and scheduled pipelines all check the ledger.

The project's own jobs can skip the scheduled pipeline, so tests do not run every hour. Add to the `rules` of each:

```yaml
  rules:
    - if: $CI_PIPELINE_SOURCE == "schedule"
      when: never
    - when: on_success
```

## 5. Settings on GitLab

Each line names the rule `/harness:platform-check` reports, so a `✗` line leads you here.

| Rule | Setting | Plan |
|---|---|---|
| `merge-on-green` | **Settings > Merge requests > Merge checks:** Pipelines must succeed. Without it a red HalterX job is only a warning | Free |
| `branch-default`, `branch-story` | **Settings > Repository > Protected branches:** the default branch and `story/*`: Allowed to merge: Developers + Maintainers; Allowed to push and merge: No one; Allowed to force push: off | Free |
| `branch-slice`, `branch-qa` | Same page: `slice/*` and `qa/*`: Allowed to push and merge: Developers + Maintainers; Allowed to force push: off | Free |
| `branch-claims` | Same page: `harness/claims`: Allowed to push and merge: Developers + Maintainers; Allowed to force push: off. Only the SM and the Tech Lead are Maintainers | Free |
| `signed-commits`, `author-check` | **Settings > Repository > Push rules:** Reject unsigned commits; Check whether the commit author is a GitLab user. Leave Reject unverified users off: agents' commits are pushed by the person supervising them | Premium |
| `code-owner-approval` | **Settings > Repository > Protected branches:** Code owner approval on the default branch | Premium |
| `approval-rules` | **Settings > Merge requests > Approval settings:** Prevent approval by merge request creator; Prevent approvals by users who add commits | Premium |
| `owners` | One group per role, named by `codeowners.group` in `.harness/config.json` (for example `@team/calc-{role}`); add its people; invite it to the project as Developer (**Manage > Members > Invite a group**) | Free |
| `claims-schedule` | **Build > Pipeline schedules:** one schedule on the default branch, for example hourly (`0 * * * *`) | Free |
| `ci-file` | `.gitlab-ci.yml` on the default branch includes the HalterX jobs (section 3) | Free |

Notes:
- GitLab accepts a signature made with a key it does not know: the push rule only ensures commits are signed. HalterX's T4 checks who made an agent's commit.
- Because of the author check, the emails in `.harness/team.json` must be each person's GitLab account email from the start. To add a person or change an email, open a merge request that changes only `team.json`, committed with an email already in the default branch's `team.json`: the checks read `team.json` from the target branch, so a merge request cannot add its own author.
- Without Premium, HalterX's checks still turn the pipeline red, but GitLab does not stop unsigned commits or approvals by the wrong person.

## 6. Check the settings

In the product repository, with `glab` logged in:

```
node .harness/run.mjs platform-check
```

or `/harness:platform-check` in Claude Code. It only reads. Each `✓` rule is in place, each `✗` rule is missing with its fix, and each `?` rule could not be read with your rights: protected branches, push rules and approval settings need Maintainer rights. Exit code 1 means a rule is missing. For self-managed GitLab the host comes from the `origin` remote; `--host` and `--repo` override it.

## 7. Try the jobs on your machine first

On a machine with Docker, in a clone of the HalterX repository, run each job on the project's remote the way a runner would:

```
node scripts/ci-local.mjs change-request --remote <bare repo of the project> --source <branch> [--target main]
node scripts/ci-local.mjs main   --remote <bare repo> --before <commit before the push>
node scripts/ci-local.mjs claims --remote <bare repo>
```

The script builds the image from your HalterX clone, clones the remote into a container, sets GitLab's `CI_*` variables and runs the job. Branches must be pushed to the remote: CI only sees what the remote has.

## 8. Upgrading HalterX

One merge request changes three places together: `harness.version` in `.harness/config.json`, and the `ref` and the image tag in the HalterX block of `.gitlab-ci.yml`. If one is missed, the jobs stop with exit code 2. Push the new version's image first (section 2).
