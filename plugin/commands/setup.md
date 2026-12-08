---
description: Link this project clone with HalterX on this machine and check your setup (run after cloning, or after changing the HalterX version)
---

Run this in the project's root folder and show the person the whole result:

```
node .harness/run.mjs setup
```

- The command writes the files meant for this machine only (`.harness/halterx.local`, `.harness/halter.local`, `.claude/settings.local.json`), turns on the git hooks, then checks each item and prints ✓, ! or ✗.
- Do not fix items marked ✗ or ! yourself unless the result gives an automatic fix; tell the person each item and its fix as the command printed it.
- If the project has no `.harness/run.mjs`, the harness is not installed in the project: suggest the SM runs `/harness:init`.
- If the command cannot find HalterX, tell the person to clone HalterX at the tag the project pins and run `node <HalterX>/scripts/install-plugin.mjs`.
