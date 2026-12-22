# Live view shows a bare web address as typed

Found 22 December 2026 while making Live view draw autolinks (commit c43b309).

- **What is wrong**
  - an address written without angle brackets, `https://example.org/page/` or `www.example.org`, shows in Live view as typed, in the muted colour (`cm-lp-url`)
  - the Preview pane and the PDF show it as a link: `marked` follows GFM, which links a bare address (`www.` gets `http://`)
  - in a footnote, `[^n]: https://example.org/bare` is the same: a link on the page, typed in Live view
- **Done looks like**
  - Live view gives a bare address the link colour (`cm-lp-link`), as it does an autolink's address
  - the caret's tooltip offers it to follow and Edit link, as for an autolink (`hiddenAt`, `app/lib/live-edit.ts`)
  - tests beside the autolink ones in `tests/unit/lib/live-preview.test.ts`, `live-edit.test.ts` and `live-footnotes.test.tsx`
  - seen in the running app in an unbound room and a local file; deployed afterwards
- **Where to change it**
  - the parser gives a bare address a `URL` node straight under the paragraph (checked with `editorParser`); in a note that is only one, the `URL` of a `LinkReference`
  - `autolinkAt` and `drawnAutolinkAt` in `app/lib/live-edit.ts` read the bracketed form; a bare address is written without brackets, so it needs only the mark and the tooltip
  - check first which `URL` nodes `marked` does not link (inside a link's words, an image, a reference definition outside a footnote), and that `www.` addresses get `http://` in the tooltip
