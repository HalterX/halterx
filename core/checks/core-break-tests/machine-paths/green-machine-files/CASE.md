# Green: the machine's own link files hold the path on purpose

`/harness:setup` writes `.harness/halterx.local`, `.harness/halter.local` and `.claude/settings.local.json`. They hold this
machine's path on purpose and are not committed (.gitignore of the project layer). The check skips them: no red.
