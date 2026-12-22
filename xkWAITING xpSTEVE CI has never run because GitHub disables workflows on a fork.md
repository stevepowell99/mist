# CI has never run, because GitHub disables workflows on a fork

For Steve to decide: switch Actions on for this repo or leave CI off. Found 22 December 2026.

- **The finding**
  - `stevepowell99/mist` is a GitHub fork of `inanimate-tech/mist`, and the CI workflow came with the fork
  - GitHub disables inherited workflows on a fork until the owner enables them: the Actions tab, signed in as Steve, says "Workflows aren't being run on this forked repository" (read 22 December 2026)
  - not minutes and not a repo setting: the Actions permissions API reports Actions enabled with all actions allowed; the workflow is `active` with 0 runs
  - the repo is public, so CI on GitHub's standard runners spends nothing from the 2,000 free minutes or the $5 Actions budget
- **What CI would run on every push and pull request to `main`**: typecheck, lint and the test suite, as three jobs (`.github/workflows/ci.yml`)
  - all three pass on `main` as of the commit that renamed this file
  - only the typecheck runs today, in the pre-commit hook
- **Options**
  - enable: one button on [the Actions tab](https://github.com/stevepowell99/mist/actions) ("I understand my workflows, go ahead and enable them")
    - gain: a lint or test break shows on the push that caused it, rather than weeks later
    - cost: a failure email to the GitHub account's address (pogol) for each red run
  - leave it off: then `CLAUDE.md`'s CI line and its coverage-floor note describe a check that never runs, and should say so
- **Recommendation**: enable
  - no cost in minutes
  - the lint errors fixed on 22 December 2026 had built up unseen
- **When decided**: update the CI line under "Hosting, deploy and secrets" in `CLAUDE.md`, then delete this file
