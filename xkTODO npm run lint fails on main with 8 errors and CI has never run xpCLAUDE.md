# `npm run lint` fails on main with 8 errors, and CI has never run

Found 22 December 2026 while landing footnotes (commit 350c269, which does not change any of these files).

- **What is wrong**
  - `npm run lint` exits 1 on `main`: 8 errors, 11 warnings
  - the CI workflow (`.github/workflows/ci.yml`: typecheck, lint, test on every push to `main`) is active, but the repo has 0 workflow runs (`gh api repos/stevepowell99/mist/actions/runs`, 22 December 2026, after two pushes that day)
  - so the lint and test jobs which `CLAUDE.md` cites are not running; only the pre-commit typecheck is
- **The errors** (file, line, what ESLint reports)

| File | Line | Error |
|---|---|---|
| `app/components/HelpPanel.tsx` | 374 | setState called synchronously within an effect |
| `app/components/ShareOnOpen.tsx` | 49 | setState called synchronously within an effect |
| `app/routes/home.tsx` | 29 | setState called synchronously within an effect |
| `app/components/PlainEditor.tsx` | 305 | ref read during render |
| `app/lib/DocumentContext.tsx` | 625 | ref read during render |
| `app/routes/docs.$id.folder.ts` | 8 | `DocRole` and `DriveMeta` imported and unused (two errors) |
| `scripts/local-gmist.mjs` | 52 | control characters in a regular expression (`no-control-regex`) |

- **The warnings**: 11, in `CodeMirrorEditor.tsx`, `QuickOpen.tsx`, `SlidesView.tsx` and others; 9 are fixable with `--fix`
- **Done looks like**
  - `npm run lint` exits 0 on `main`
  - each setState-in-effect and ref-during-render error fixed at its cause, or disabled on that line with the reason, after reading what the effect is for; the two in `PlainEditor.tsx` and `DocumentContext.tsx` are on the save path, so check `docs/technical-architecture.md`, "Drive sync and conflict safety", first
  - the regular expression in `local-gmist.mjs` matches control characters on purpose (see its comment), so that one probably takes a disable comment
  - typecheck and `npx vitest run` pass; deployed, since app code changes
- **Find out and say**
  - why Actions does not have any runs: disabled for the repo, or out of minutes (hub memory `reference_github_actions_minutes`)
  - whether to switch it back on is Steve's call, since it spends Actions minutes
