# Live view strikes through every substitution, so Final shows accepted text as deleted

Found 2 December 2026 from the Garden session: in Final view, Steve saw accepted text on the minimalist page drawn struck through, as if deleted (screenshot in that session).

## Seen (Live, Final, local gmist opened from Whippet)

- File: Garden `content/001 Working Papers/005 Minimalist coding for causal mapping ((minimalist)).md`, line 157
  - source: `{~~This also keeps us ... we add nothing else~>This also keeps us closer to the cognitive truth: ... the speakers' words~~} (see the ...)`
  - Final hides the old text, as it should, but draws the replacement with a line through it
- Every substitution in a Live document should do the same, in Suggestions view too (the green new text struck through); on this page also lines 86, 89, 135, 669 and 673; not checked one by one

## Why

- The editor parses with the GFM base (`markdown({ base: markdownLanguage })`, `CodeMirrorEditor.tsx` ~288), so `{~~ ... ~~}` reads as a `Strikethrough` node: `~~` after `{` opens, `~~` before `}` closes
- `liveHighlight` (`cm-live-preview.ts` ~1341) gives `tags.strikethrough` a `line-through`, across the whole node, the replacement included
- `crossesCritic` keeps a node's marks only where the node cuts a span's edge; the span contains this node whole, so it counts as ordinary strikethrough
- Preview had the same fault and was fixed in `critic.ts` (`rewriteSpans`, "a substitution's `~~` used to reach `marked`"); the editor's own parse never was

## Fix direction

- The class of fault: the editor's markdown parse reads CriticMarkup delimiters as markdown syntax
- Options
  - A Lezer `MarkdownConfig` inline parser, run before `Strikethrough`, that takes each `{~~ ... ~~}` (and the other four span types) as a node of its own, so no markdown construct can claim its delimiters: recommended
  - Or drop the strikethrough style wherever a `Strikethrough` node's marks coincide with a substitution's delimiters: smaller, but leaves the parse wrong for whatever else reads the tree (`live-edit.ts` reads `Strikethrough` too)
- Done when
  - line 157 of the minimalist page reads as plain text in Final, and as red-then-green without a line through the green in Suggestions
  - a unit test covers a substitution in Live view

## Also seen, same page, lower priority

- Tables drawn inside a long deletion stay visible in Final
  - `{-- ... --}` over lines 837–905: the exercise table (line 886) is still drawn, among about 30 blank numbered lines (checked in the browser: a `.cm-lp-table` inside no `.cm-deletion`)
  - `BlockWidget` (`cm-live-preview.ts` ~1365) draws `b.source` alone, so the span's class never reaches it; `display: none` on the hidden spans leaves each `.cm-line` standing
  - fix: in Final and Original, replace each dropped range with a `Decoration.replace` (block-level over whole lines) instead of hiding it by CSS
- A heading whose line starts or ends a span (`{++# Mapping the same claims three ways`, line 586; `++}# Positioning within qualitative research`, line 657) shows in Final as a body line with a literal `# `, because the parse sees the delimiter first; the inline-parser fix above does not reach this, since it is a block-level parse
- The Garden's published page is right throughout, so all of this is the editor alone
