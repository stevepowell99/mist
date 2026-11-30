# Preview draws pale fills with near-white text in the dark theme

- Seen 30 November 2026, local gmist, dark theme, Split view of a document with no `theme:` (`_tmp/examples/live-blocks-check.md`): a `::: {.card}` box is a pale fill and its words are near-white, so they are close to unreadable
- Cause: `.preview` takes `color: var(--color-ink)`, which the dark theme makes `#e5e5e5`; the grammar's pale fills (`deck-base.css`, `.bg-*`, `.light`, cards) set dark ink only through `--text`, so plain text inside them inherits the light ink
- A themed document is fine: the theme sets `.preview { background; color }`
- Live view already draws its slides and parts on the page colours (`app.css`, `.cm-lp-part.preview`); Preview could do the same for an unthemed document in the dark theme, or the pale fills could set `color: var(--text)`
- Check in all three modes once fixed
