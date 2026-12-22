# `docs/markdown-and-criticmarkup.md` still says comment threads are stored in frontmatter

Found 22 December 2026 while adding the Footnotes section to that file (commit 350c269).

- **What is wrong**
  - the sections "Comments and threads" and "Round-trip contract" describe comment threads kept in YAML frontmatter under the `mist` key, with a `resolved` field, serialised on download and parsed on upload
  - gmist has kept comments as text since 1 December 2026: `{==the words==}{>>Name: note<<}{>>Name: reply<<}`, and Resolve deletes the thread (`CLAUDE.md`, "Sync and saving"; `app/lib/cm-comments.ts`)
  - a `mist:` block in an older file is kept as written and never read
  - the same file's limitations list says the serialiser converts "marks" to delimiters, which predates the CodeMirror editor over raw markdown
- **Done looks like**
  - the two sections say what is the case now: a comment and its replies are CriticMarkup text beside the words they are about, what Resolve does, and what happens to an older file's `mist:` block
  - every other statement in the file checked against the code it describes (`app/lib/critic.ts`, `cm-comments.ts`, `thread-serialization.ts`), and corrected or deleted
  - the doc says what is the case, without an account of what changed
  - docs only: commit to `main`, no deploy needed
