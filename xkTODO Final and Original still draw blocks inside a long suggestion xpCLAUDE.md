# Final and Original still draw blocks inside a long suggestion

Found 2 December 2026 from the Garden session: Steve saw the minimalist page "even in Final view still has some deletions and additions".

## Seen (Live, Final, local gmist opened from Whippet)

- File: Garden `content/001 Working Papers/005 Minimalist coding for causal mapping ((minimalist)).md`
- A `{-- ... --}` over lines 837–905 (a deleted annex: headings, two tables, four `![[...svg]]` embeds)
  - prose hidden, as it should be
  - the exercise table (line 886) still drawn, among about 30 blank numbered lines; checked in the browser: a `.cm-lp-table`, inside no `.cm-deletion`
  - the alcohol table (line 851) is the same construct; not checked on its own
- Headings next to a delimiter lose their heading: `{++# Mapping the same claims three ways {#opposites-example}` (line 586) and `++}# Positioning within qualitative research` (line 657) show as body lines starting with a literal `# `
- By symmetry, Original should draw the two tables inside the `{++ ... ++}` at 586–657: not checked
- The Garden's published page is right (both headings are `<h1>`, the annex is gone), so this is the editor alone

## Why

- Final and Original hide the dropped side by CSS on mark classes: `app/app.css` ~708, `.critic-final .cm-deletion { display: none }`
- The marks from `cm-criticmarkup.ts` never reach a block widget
  - `BlockWidget` (`cm-live-preview.ts` ~1365) draws `b.source` alone through `slideLiveHtml`, which sees no delimiters when the span opened before the block
  - same for the mermaid, code, rule and slide widgets
- `display: none` on the spans leaves each `.cm-line` standing, hence the blank lines
- The Lezer parse runs on the source, where the `#` is not at the start of the line

## Fix direction

- The class of fault: a view's visibility is carried by mark CSS, which block-level output never gets
- Options
  - In Final and Original, a view-specific `Decoration.replace` over each dropped range, block-level where it covers whole lines: removes the tables, embeds and blank lines with one mechanism; recommended
  - Or give each block widget the class of the span that wholly contains it: smaller, but keeps the blank lines and leaves the partial-overlap case open
- Headings: decide whether Final and Original parse the stripped text (as Preview does, `stripCritic` before `marked`) or live with it
- Done when
  - the minimalist page in Final shows none of the annex
  - both headings render as headings in Final
  - Original shows nothing of the opposites-example section
  - a unit test covers a deletion holding a table
