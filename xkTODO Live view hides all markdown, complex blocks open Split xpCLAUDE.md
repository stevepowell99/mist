# Live view hides all markdown; complex blocks open Split

- **Decided:** Steve, 30 November 2026: "we can do whatever is simple and with complicated things - tables? - launch the split viewer"
- **Goal:** a reviewer in Live view never sees markdown syntax, as in Google Docs; the source is seen only in Split
- **Order:** after the two save fixes have landed, since they share this checkout
  - `xkTODO a room must never write a state older than the Drive revision it last saw xpCLAUDE.md`
  - `xkTODO make open reuse the room per Drive file id.md`

## In scope (the simple part)

- **Inline marks never revealed in Live view**, whatever the cursor does
  - heading `#` runs, emphasis, links, list and quote markers, frontmatter
  - CriticMarkup delimiters too: additions, deletions, comments and highlights shown only by their styling
    - today `cm-live-preview.ts` never hides anything inside a CriticMarkup span; changing that is the fragile part, next to the open fault in `suggester's first typing lost in about one stress run in seven xkTODO xpCLAUDE.md`
- **Formatting without typing syntax:** keyboard shortcuts (bold, italic, heading, link), where not already there; a small toolbar only if it is simple
- **Links:** a popover to edit the URL if simple; otherwise a click on the link opens Split at it
- **Blocks stay drawn and never turn to source in Live view:** tables, `:::` divs (cards, callouts, panels, columns), raw HTML and SVG, mermaid and other diagram fences, images, and in a deck the slides themselves
  - a click on a block opens Split with the editor's cursor at that block
  - commenting on a block from Live view, if simple

## Rules to settle and test

- Where the caret goes at the edge of a hidden mark: typing after a bold word, before a link
- Deleting the last letter inside a mark must not leave an empty `****`
- Selecting across hidden marks, and what a copy puts on the clipboard
- Suggest mode: typing beside hidden CriticMarkup must be recorded in the right span

## Reuse, do not rebuild

- `hideRanges` (pure, already tested): the never-reveal rule belongs there
- `blockField`, `slideParts`, `slideBlocks`: drawing already exists; remove the reveal-on-touch path in Live view rather than adding a new one
- `slideClickPos`, `tableClickPos`: they already compute the source position of a click; send it to Split instead of revealing in place
- Keep the 8 September 2026 invariants in `docs/technical-architecture.md`: rebuild on a new syntax tree, and nothing called from `build()` may throw

## Out of scope

- Editing a block in place while it stays drawn
- Any rich-text or node model (the `CLAUDE.md` rule stands)

## Done

- Live view on `gmist-examples-deck.md` and `gmist-examples-doc.md` (in `19c-slides`) hides all markdown, checked by screenshot
- A click on a table, a card and an SVG opens Split at that block
- Unit tests for the new `hideRanges` rule and the boundary cases above
- `README.md` and `docs/technical-architecture.md` describe the present behaviour
- This file deleted
