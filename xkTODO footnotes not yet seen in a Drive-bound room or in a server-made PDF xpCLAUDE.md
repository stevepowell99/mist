# Footnotes not yet seen in a Drive-bound room or in a server-made PDF

Footnotes shipped on 22 December 2026 (commit 350c269).

- **Seen working in a browser**
  - an unbound room on the deployed worker: Live and Split
  - an unbound room on a dev server from the same commit: Live, Split, Final, Original, the click from a number to its note and back, typing a new footnote, and the `/print` page
  - a local file in the local gmist on port 5173, after its restart on the new build: Live
  - a local file on a dev server from the same commit: Live and Split
- **Not yet seen**
  - a Drive-bound room, which uses the same editor and Preview as an unbound room; it needs a signed-in gmist session, and the bot cookie has expired
  - the PDF file the server makes from `/print/:id/pdf` (headless Chrome on the worker); only the `/print` page it prints was looked at
- **How to check**
  - the `gmist-live-test` skill: a throwaway `.md` in the gmist examples folder holding the cases of `tests/fixtures/footnotes.ts`, opened through `/open?file=`
  - in Split, a number at each reference and the notes listed at the foot
  - Share, then PDF: the notes at the foot of the last page, and a click on a number goes to its note
- While the Drive-bound room is open, also look at bare web and email addresses in Live view (commit 33a3b09, seen in a local file and an unbound room only)
- Delete this file once both have been seen.
