Green case for K14: the scaffolder re-links the project and writes `.harness/halter.local`, which holds the machine's Halter
path on purpose (D14) and is not committed. The check skips the machine's own files (also `.claude/settings.local.json`,
tested in `core/duong-dan-may.test.mjs`), so it must not report red.
