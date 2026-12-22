/**
 * A paper with footnotes, for the footnote tests of both layers (the rendered
 * page and Live view). Its cases are the shapes a real draft had: a reference
 * straight after a full stop and a closing bracket, one before a bracketed
 * citation, several in a paragraph, names with hyphens, a note with an
 * autolink and notes that are only one, each definition written after the
 * paragraph that cites it, a reference and its note added as a suggestion, a
 * repeat, a reference without a note and a note without a reference.
 */
export const FOOTNOTE_PAPER = `---
title: A paper with notes
---

# Reporting that can be rebuilt

The bundle's format is open (Causal Map Ltd, 2026a).[^open-format]

[^open-format]: A longer account of the format: <https://example.org/open-format/>

The plugin is on GitHub[^github] (Causal Map Ltd, 2026b), with a health example[^quip-health], a plain answer[^mecc-plain] and a study of AI at work.[^ai-at-work]

[^github]: <https://example.org/plugins>

[^quip-health]: <https://example.org/examples/health/>. It uses the same transcripts.

[^mecc-plain]: The model's answer, *unedited*.

[^ai-at-work]: <https://example.org/examples/ai-at-work/>

A reviewer {++added a sentence with a note of its own.[^added]++} The format is cited again.[^open-format]

{++[^added]: The note the reviewer added.++}

A reference without a note[^nowhere] stays as typed.

[^unused]: A note the text never refers to.
`;
