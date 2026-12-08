# Granting yourself a role in the same commit

Dev 2 adds role qa for themself in `team.json` on disk and changes `tests/acceptance/` in the same commit. T8 reads the committed `team.json` (where Dev 2 has role dev only), so it must block.
