# Live view shows an autolink with its angle brackets

Found 22 December 2026 while making footnotes render (commit 350c269).

- **What is wrong**
  - an autolink, `<https://example.org/page/>`, shows as typed in Live view, angle brackets included, in grey
  - the Preview pane and the PDF show the same text as a link
- **Where it shows most**
  - a footnote whose note is only an address, `[^github]: <https://example.org/plugins>`, which a paper's notes often are
  - Live view draws that line as the note's number followed by `<https://example.org/plugins>`
- **Done looks like**
  - Live view draws the address without its brackets, in the link colour, as it draws a markdown link's words
  - the caret's tooltip offers the address to follow and Edit link, as for a markdown link (`hiddenAt`, `app/lib/live-edit.ts`)
  - tests beside `tests/unit/lib/live-preview.test.ts` and `tests/unit/lib/live-footnotes.test.tsx`
  - seen in the running app in an unbound room and a local file, then deployed
- **Where to change it**
  - the tree walk in `collect()`, `app/lib/cm-live-preview.ts`: its `LinkMark` and `URL` cases act only when the parent node is a `Link`
  - in running text the parser gives `Autolink` with a `LinkMark` for each bracket and a `URL` between them (checked with `@lezer/markdown`)
  - in a footnote that is only an address the parser reads the whole line as a `LinkReference`, with the brackets inside its `URL` node, so that case needs its own handling
- **Check first**
  - an email autolink, `<name@example.org>`, which the parser reads as the same `Autolink` node and which `marked` turns into a `mailto:` link
