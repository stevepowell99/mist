# Live view: clicks below a table or card land a line or more too low

Found 30 November 2026, Drive room on the live site (version `a970704e`), Steve's Chrome.

- **Seen:**
  - clicking inside "Last paragraph for typing.", below one table and one card, put the cursor on the line after it (17 for 16);
  - typing then went onto the wrong line.
- **Cause, measured:**
  - CodeMirror's height map put line 17 at top 528, while the DOM drew it at 579, about 50 px lower;
  - `posAtCoords(150, 562)` returned line 17.
- **Why:** block widgets carry vertical CSS margins, which CodeMirror's height map does not count (block widgets must not have vertical margins):
  - `.cm-lp-block { margin: 0.6em 0 }`
  - `.cm-lp-part.preview { margin: 0.4em 0 }`
  - `.cm-lp-slide.preview { margin: 1.1em 0 }`
  - `.cm-lp-rule { margin: 1em 0 }`
  - `.cm-lp-table table` margin 17.8 px (a child, but inside the widget's box, so likely fine; check)
- **Effect:** the offset adds up block by block, so in a long document a click lands several lines too low. Clicks on a block itself are unaffected, because they open Split by source position.
- **Fix:** turn each vertical margin on the widget element into padding (or a spacer inside it), keeping the look; then click a paragraph below several blocks in Live view and check the cursor line.
- **Done when:** a click on any paragraph below tables, cards, slides and rules puts the cursor on that paragraph, in local mode and in a Drive room.
