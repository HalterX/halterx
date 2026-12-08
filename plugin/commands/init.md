---
description: Install the HalterX project layer into a product repo (the SM runs it once); --preview shows what it would do and writes nothing
argument-hint: --group "@group/project-{role}" [--platform gitlab|github] [--ci-project <owner>/halterx] [--preview] [--name <project name>] [--description <description>]
---

Find the HalterX folder on this machine: the environment variable `HALTERX_HOME`, otherwise the first line of the file `~/.halterx/home` (the one-time install writes it). If neither exists, stop and tell the person to clone HalterX and run `node <HalterX>/scripts/install-plugin.mjs`.

Then run this in the product repo's root folder, with `<HalterX>` replaced by the path you found:

```
node "<HalterX>/core/cli.mjs" init $ARGUMENTS
```

- Without `--preview`, if the person has not seen a preview in this session yet: run with `--preview` first, let the person read it, and ask again before the real install.
- A real install needs `--group`: the name pattern of each role's GitLab group or GitHub team, containing `{role}` (for example `"@team-project/abc-{role}"`). If it is missing, ask the person.
- The platform (GitLab or GitHub) is read from the `origin` remote; the preview says which. If it is wrong or the repo has no remote yet, pass `--platform gitlab` or `--platform github`. `--ci-project` is the path of the HalterX repo on that platform (`<owner>/halterx`); if the person does not know it, leave it out: the CI file then holds a placeholder to fill in.
- The command stops before writing anything when something is in the way (the project sets its own `core.hooksPath`, `CLAUDE.md` too long, already installed, git has no `user.email`…): show those lines to the person as they are; do not change the project's git configuration or hooks yourself.
- The command does not commit and does not link the machine. Show the person the "Next steps" part of the result as it is: fill in `team.json`, run `/harness:setup`, the `--full` gate must be green, then the SM commits on branch `config/harness-init` and opens a merge request (GitLab) or pull request (GitHub).
