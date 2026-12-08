# HalterX

A harness for agile teams that build products with Claude Code agents, on GitLab or GitHub. This repository holds the
harness itself: the gate and its checks, the claims ledger, the runner, the Claude Code plugin, the project layer that
`/harness:init` writes, and the CI jobs. Start with `README.md`; the contribution rules are in `CONTRIBUTING.md`.

Status: preview (0.x). Releases are exported from the maintainers' repository with a fresh history.

## Map

| Need | Where |
|---|---|
| The gate (`--fast`, `--full`, `--break-tests`) | `core/gate.mjs` |
| Team checks (T*) and their break tests | `core/checks/`, `core/checks/break-tests/` (`green-…` must pass, `warn-…` only warn) |
| Break tests of HalterX for the core checks (K*) | `core/checks/core-break-tests/` |
| Claims ledger (`harness/claims`), `claim`, `release`, `status` | `core/claims/` |
| Runner (`/harness:run`), Stop hook | `core/runner/`, `core/hooks/turn-done.mjs` |
| Command-blocking hook and its good and bad commands | `core/hooks/guard.mjs`, `core/hooks/break-tests/` |
| GitLab and GitHub: CI variables, words, settings check | `core/platform/` (nothing else reads CI variables) |
| Team file, events, commit trailers, IDs, CODEOWNERS | `core/lib/`, `core/codeowners.mjs` |
| Messages shown to people | `core/i18n/en/` (never inline) |
| Project entry point (`gate`, `claim`, `setup`, `init`, `platform-check`) | `core/cli.mjs`; project layer in `templates/project/` |
| Plugin `harness`, marketplace, one-time install | `plugin/`, `.claude-plugin/marketplace.json`, `scripts/install-plugin.mjs` |
| The bridge to the pinned Halter core | `core/lib/halter.mjs` (the only file that knows the core's names) |
| Pinned Halter core (never edit by hand); new pin | `vendor/halter/`, `scripts/update-vendor.mjs` |
| CI jobs, GitLab template, GitHub reusable workflow, image | `ci/`, `.github/workflows/halterx.yml` |
| CI of this repository (Linux, macOS, Windows) | `.github/workflows/ci.yml`, `ci/self-check.mjs` |
| User guides; changes per version | `docs/guide/`; `CHANGELOG.md` (update it with every user-visible change) |

## Checks

```
node --test "core/**/*.test.mjs" "scripts/**/*.test.mjs"
node core/gate.mjs --full
node core/gate.mjs --break-tests
node ci/self-check.mjs              (all of the above and the core's tests)
node scripts/check-linux.mjs        (the same on Linux, needs Docker)
```

Enable the git hooks once per clone: `git config core.hooksPath .githooks`.

## Rules

1. English everywhere: code, file names, flags, config keys, event IDs, messages, templates, documents.
2. Do not edit `vendor/halter/`. Adapt to the core in HalterX's own code; a change to the core comes with a new pin.
3. A new check needs break tests. Never weaken a check or a test to make it green.
4. Platform words (merge request, pull request) come from `core/platform/`, never from other code.
5. Node's standard library only; tests do not touch the network and clean up their temporary folders.
6. Keep this file under 100 lines and 8 KB: it is a map, details belong in the code and `docs/guide/`.
