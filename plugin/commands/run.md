---
description: Run a harness agent (pm, ba, architect, dev, qa, reviewer, retro) on an item you hold, in a supervised terminal tab with Code Mode
argument-hint: <role> <item> [--prompt "<handoff>"] [--model <model>] [--no-code-mode]
---

Run in the project's root folder, as one Bash command on its own:

`node .harness/run.mjs run $ARGUMENTS`

- `<item>` is the claims-ledger item the person holds for ba, architect, dev and qa (for example `ABC-101/s1`), or a story key for pm, reviewer and retro (for example `ABC-101`).
- If the person described the work, pass it as the handoff with `--prompt "<what the agent should do>"`. Keep it to what the person said; do not add instructions of your own.
- On Windows the agent opens in a new Windows Terminal tab and this command returns at once. Tell the person to supervise the agent in that tab: they can press Esc and type at any time, and the tab closes by itself after a report ending with `[harness:done]`.

Show the person the output as it is. If the runner refuses (an item they do not hold, an agent already running in this folder, git's index lock, a clone that is not set up), explain the reason it gave and the way out it gave. Do not retry with other arguments, do not delete git's lock file, and never start the agent as a subagent instead: harness agents run only through this runner.
