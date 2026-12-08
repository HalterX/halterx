# Project scaffolding templates

The scaffolder `core/khoi-tao/tao-du-an.mjs` (C1, C9; stage 5) uses the files here when it scaffolds a new project:

```
node <Halter>/core/khoi-tao/tao-du-an.mjs <project folder> --ten "Project name" --mo-ta "One sentence"
```

| File | Role |
|---|---|
| `CLAUDE.md.mau` | The project's map (≤ 100 lines, K4). The placeholders `{{TEN}}`, `{{MO_TA}}`, `{{NGAY}}`, `{{CODEX}}` are filled in at scaffold time. The `.mau` suffix keeps Halter's checks from treating it as a real map |
| `.claude/settings.json` | Built-in blocking rules (deny). No allow line touches the real environment; check K9 guards this. The only hook here is the link check at session start (`node .harness/chay.mjs kiem-noi --hook`, debt 18), which needs no path to Halter. The command-blocking hook (`core/hooks/chan-lenh.mjs`) and the hook that records the session's profile are **not** here but in each machine's `.claude/settings.local.json` (D14), written by the scaffolder |
| `chay.mjs` | The launcher, copied to the project's `.harness/chay.mjs`: git hooks and agents call Halter through it; it reads this machine's Halter path from `.harness/halter.local` or the `HALTER_HOME` variable (D14). `kiem-noi` checks, without Halter, whether the project is linked on this machine (Halter path, git hooks, command-blocking hook) |
| `.gitignore` | Ignores `.secrets.env` at every folder level, `node_modules/`, and the two machine-specific files (`.harness/halter.local`, `.claude/settings.local.json`) |

These templates are in English. A machine with a language pack (`.halter-lang.local`, D16) may hold its own copies under `<pack>/<lang>/templates/du-an/`; the scaffolder reads a file from there when the pack has it (`localizedPath` in `core/lib/i18n.mjs`).

Everything else (the `.harness/config.json` configuration with the 7 agents' edit permissions and `chay_agent`, the learning log, the cost log, `.githooks/`, the `docs/` and `tests/nghiem-thu/` folders) is generated in code: see `tepSinh()` in `core/khoi-tao/tao-du-an.mjs`.
