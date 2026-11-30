# A full stop typed in a suggestion opens the class picker, and Enter inserts a class

Found 30 November 2026, Drive room on the live site, suggest link, Live view.

- **Seen:**
  - typing "Reviewer addition." opened the "Component" class picker;
  - typing "Next." then Enter left `Next.bignum` in the text, because Enter took the picker's first entry instead of starting a new paragraph.
- **Who it hits:** every reviewer on a suggest link, since everything a suggester types sits inside `{++ ... ++}`. Also an editor typing inside an open suggestion. Live view and Source view alike.
- **Cause:** `classSource` in `app/lib/cm-classes.ts` offers classes when the last `{` before the cursor on the line is unclosed (`inBraces`). A CriticMarkup opener (`{++`, `{--`, `{~~`, `{>>`, `{==`) counts as such a `{`.
- **Fix:** treat the brace as a Pandoc attribute only when it opens one: not when the next character is `+`, `-`, `~`, `>` or `=`. Add a unit test for a `.` typed inside `{++ ... ` and inside `{.class`.
- **Done when:** typing a sentence and Enter in suggest mode gives a new paragraph with nothing inserted, and `{.` and `::: {.` still offer classes.
