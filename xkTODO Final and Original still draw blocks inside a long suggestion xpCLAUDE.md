# Final and Original still draw blocks inside a long suggestion

Found 2 December 2026 from the Garden session, on the minimalist working paper in Live view (local gmist opened from Whippet). Lower priority: the page reads, but the dropped side of a long suggestion leaves blocks and blank lines behind.

- File: Garden `content/001 Working Papers/005 Minimalist coding for causal mapping ((minimalist)).md`
- The Garden's published page is right throughout, so this is the editor alone

## Tables drawn inside a long deletion stay visible in Final

- `{-- ... --}` over lines 837–905: the exercise table (line 886) is still drawn, among about 30 blank numbered lines (checked in the browser: a `.cm-lp-table` inside no `.cm-deletion`)
- `BlockWidget` (`cm-live-preview.ts` ~1365) draws `b.source` alone, so the span's class never reaches it; `display: none` on the hidden spans leaves each `.cm-line` standing
- Fix: in Final and Original, replace each dropped range with a `Decoration.replace` (block-level over whole lines) instead of hiding it by CSS

## A heading whose line starts or ends a span shows its `#`

- `{++# Mapping the same claims three ways`, line 586; `++}# Positioning within qualitative research`, line 657
- In Final this shows as a body line with a literal `# `: the block parse sees the delimiter first, so the line is a paragraph
- The inline CriticMarkup parse (`app/lib/cm-markdown.ts`) does not reach this, since headings are a block-level parse
- Fix direction: a block-level step in the same `MarkdownConfig`, or have Live view strip a leading/trailing delimiter before deciding the line is a heading
