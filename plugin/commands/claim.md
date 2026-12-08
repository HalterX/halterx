---
description: Claim a work item in the claims ledger (for example ABC-101/s1); also shows who holds what
argument-hint: <item> | status [<item>] | release <item> [--reason "<reason>"]
---

Run in the project's root folder:

- `$ARGUMENTS` is an item id (for example `ABC-101/s1`): `node .harness/run.mjs claim $ARGUMENTS`
- `$ARGUMENTS` starts with `status` or `release`: `node .harness/run.mjs $ARGUMENTS`

Show the person the result as it is. If the claim succeeds, suggest creating the item's branch with the name the command printed (`git switch -c <branch>` from the right base branch, spec section 6.12). If it is refused, say clearly who holds the item; do not retry, and do not claim another item on the person's behalf. The command needs network access to the remote: report network errors word for word.
