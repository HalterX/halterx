# Contributing to HalterX

Thank you for helping. Issues and pull requests are welcome: bug reports, setups that do not work on your GitLab or GitHub, unclear messages, and fixes.

## How changes reach a release

This public repository is published from the maintainers' repository: each release adds one commit, tagged `v<version>`, on top of the previous one. The history here is never rewritten, so forks and open pull requests keep working across releases. A pull request here is reviewed here; once accepted, the maintainers apply it in their repository and it appears in the next release commit, with you credited in the changelog. So a merged change may show up here only at the next release.

## Before you open a pull request

Run, from the repository root:

```
node --test "core/**/*.test.mjs" "scripts/**/*.test.mjs"
node core/gate.mjs --full
node core/gate.mjs --break-tests
```

All three must pass. On a machine with Docker, `node scripts/check-linux.mjs` runs them on Linux too. HalterX uses Node's standard library only: do not add dependencies.

## Rules of the code

- **English everywhere** in code, file names, messages, templates and user documents. Messages live in `core/i18n/en/*.json`, never inline.
- **Platform words come from the platform layer.** Code says "change request"; only text shown to people says merge request (GitLab) or pull request (GitHub), filled in from `core/platform/`. Nothing outside `core/platform/` reads a CI platform's variables.
- **A new check needs break tests.** Every check in `core/checks/` has cases in `core/checks/break-tests/` that make it fail; `--break-tests` proves the check catches them. Never weaken a check to make it pass.
- **Do not edit `vendor/halter/`.** It is a pinned copy of the Halter core, checked file by file (T7). Changes to it come from a new pin (`scripts/update-vendor.mjs`). Adapt to the core in HalterX's own code instead.
- **Tests do not touch the network** and clean up their temporary folders. A test that needs a platform's API answers from recorded responses (see `core/platform/check.test.mjs`).
- Keep each change focused, with a test that fails without it.

## Reporting a bug

Say which version (`plugin/.claude-plugin/plugin.json`), GitLab or GitHub (and which plan), the operating system, the command you ran, and its output. Remove tokens, emails and internal host names before posting.

## Code of conduct

Taking part means following the [code of conduct](CODE_OF_CONDUCT.md).
