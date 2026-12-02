# Outline and Suggestions preview miss a heading behind a CriticMarkup delimiter

Found 2 December 2026, fixing the editor's side of the same fault (commit "Final and Original remove whole lines; headings behind a delimiter parse as headings").

- Lines such as `{++# Mapping the same claims three ways` and `++}# Positioning` (the Garden minimalist paper, lines 586 and 657)
- The editor now reads them as headings in every view (`CriticLead` in `app/lib/cm-markdown.ts`, `criticLead` in `critic.ts`)
- Still read as paragraphs:
  - the outline panel: `HEADING_RE` in `app/lib/outline.ts`, a line-start regex
  - Split's rendered page in Suggestions: `renderCriticHtml` wraps the span as `<span class="cm-addition"># Mapping …`, which marked reads as a paragraph; a span crossing blocks also wraps tables and lists badly
  - Final and Original previews are right (`stripCritic` removes the delimiters first)
- Change the two together: the scroll sync pairs the outline's headings with the preview's (comment in `extractOutlineFromText`)
- Fix direction: `renderCriticHtml` closes and reopens a span at each block boundary, with the opener moved behind the block's lead (`criticLead`); the outline looks past the same lead
  - `toggleHiddenText` and `moveSection` edit the heading line by its text, so check them with a lead in front
- Other line-start heading regexes, unchecked against a lead: `cm-comments.ts:183`, `cm-live-preview.ts` slide parts (`inPara`), `source-anchors.ts`, `word-count.ts`, `slide-cursor.ts` (`incrementalFragmentCount` and below)
  - `slides-build.ts` is safe: it reads `stripCritic` text, without any delimiter left
- Root fix rather than another regex each: one shared reading of where a block starts behind a lead, or headings taken from `editorParser`, used by all of these
