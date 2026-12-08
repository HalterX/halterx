---
description: Check the project's settings on GitLab or GitHub that HalterX needs (protected branches or rulesets, required pipeline, signed commits, code owners, the claims schedule); reads only, changes nothing
argument-hint: [--platform gitlab|github] [--repo <group/project | owner/repo>] [--host <host>]
---

Run in the project's root folder:

```
node .harness/run.mjs platform-check $ARGUMENTS
```

- It reads the settings through the platform's CLI (`glab` for GitLab, `gh` for GitHub) with the person's own login, and changes nothing. If the CLI is missing or not logged in, tell the person to install it and run `glab auth login` or `gh auth login` themselves; never ask for or handle a token.
- Show the result as it is. Each `✗` line is a missing setting with its fix: the SM or the repository's admin changes it in the platform's settings. Do not change platform settings on the person's behalf, even if the CLI could.
- A `?` line could not be read with the person's rights (some settings need Maintainer or admin rights, or a paid plan): it is not a failure; say who could read it.
- Exit code 1 means a setting is missing; 2 means the check could not run (no remote, no CLI, repository not readable).
