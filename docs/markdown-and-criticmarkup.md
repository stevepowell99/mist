# Markdown and CriticMarkup

How mist stores, imports, and exports document content.

## Goal

All content lives in a single Markdown file: the document text, formatting, suggested edits, comments, and thread metadata. The file is the canonical format. Success means **round-tripping with no loss**: download a document, upload it again, download it again — the two downloads are identical.

## Markdown

mist documents are plain Markdown. The underlying text retains the Markdown characters (`**bold**`, `# heading`, etc.) rather than converting to rich-text nodes. The Markdown you type is the Markdown you get back on download.

### Limitations

These are editor limitations that prevent perfect round-tripping in some cases:

- The editor is paragraph-based. Each line is an independent paragraph. There is no concept of nested block structures (e.g. a list item containing a blockquote) — these render correctly in preview but are flat paragraphs in the editor.
- LaTeX, definition lists and Obsidian's `%%comments%%`, `#tags` and block ids show as typed.

### Footnotes

A document's footnotes are written as Pandoc and GitHub write them: a reference `[^name]` in the text and a definition `[^name]: the note` on a line of its own. The file keeps both exactly as typed; only the display changes.

```
The bundle's format is open (Causal Map Ltd, 2026a).[^open-format]

[^open-format]: A longer account of the format: <https://example.org/open-format/>
```

- **Preview, Split and the PDF** show a superscript number at each reference, linked to its note, and list the notes at the foot of the document, above the reference list. Each note ends with a link back to its first reference.
- **Live view** shows the same number at each reference. A definition stays where it is written, with its `[^name]:` label drawn as the note's number and the line set a little smaller, so the note is edited in place. With the caret against a reference, the tooltip shows the note's words and offers Edit footnote, which shows the reference as typed.
- **Numbering** is by the order in which the text first refers to each note, wherever the definitions are written; a note cited twice keeps one number. Final and Original number the notes of the text they show.
- A reference without a definition shows as typed, and so does a definition which the text never refers to, in both layers.
- A name can hold letters, digits and hyphens (`[^ai-at-work]`), but no spaces. A footnote inside code or inside a comment is not read as one.
- A definition starts a block: at the start of the document, or after a blank line, a heading or another definition. The lines directly under it continue the note. A note is one paragraph; where a name is defined twice, the first definition is the note.
- A reference or a whole note inside a suggestion (`{++ ... ++}`) is numbered and keeps the suggestion's colour.
- **Decks** do not render footnotes, because a slide does not have a foot to list them at; in a deck they show as typed.

The reading of the syntax is `scanNotes` in `app/lib/footnotes.ts`, which both layers use, so they cannot number differently.

## CriticMarkup

Suggested edits use [CriticMarkup](https://criticmarkup.com/), a plain-text convention for tracking changes in Markdown files. mist supports four of the five CriticMarkup types.

### Supported syntax

| Type | Syntax | Example |
|------|--------|---------|
| Addition | `{++ ++}` | `{++new text++}` |
| Deletion | `{-- --}` | `{--removed text--}` |
| Comment | `{>> <<}` | `{>>This needs a citation<<}` |
| Highlight | `{== ==}` | `{==highlighted passage==}` |

### Not supported

| Type | Syntax | Alternative |
|------|--------|-------------|
| Substitution | `{~~old~>new~~}` | Use `{--old--}{++new++}` |

Importing a file with substitution syntax returns a 400 error with a message explaining the alternative.

### Suggest mode

When suggest mode is active, typing and deleting produce CriticMarkup instead of direct edits:

- **Typing new text** inserts it as an addition (`{++new text++}`).
- **Deleting text** marks it as a deletion (`{--deleted text--}`) — the text remains visible but struck through.
- **Deleting inside an existing addition** removes the added text normally (shrinks the addition).
- **Deleting already-deleted text** is a no-op.

Mode syncs across all connected clients.

### Highlight + comment pairing

A highlight can be paired with a comment to annotate a specific passage:

```
{==highlighted text==}{>>This is the comment about the highlighted text<<}
```

On import, this is split into two adjacent ranges: a highlight and a comment. The comment links to a thread (see below) while the highlight marks the passage being discussed.

### Accept and reject

Each suggestion (addition or deletion) can be accepted or rejected:

- **Accept addition**: the addition markers are removed, text stays.
- **Reject addition**: the text is removed.
- **Accept deletion**: the text is removed.
- **Reject deletion**: the deletion markers are removed, text stays.

### Limitations

- **Multi-paragraph CriticMarkup** is not supported. Each line is parsed independently, so a deletion that spans two paragraphs should be two separate deletions.
- **Precedence on export**: if text has multiple CriticMarkup types (which shouldn't normally happen), the serializer uses the first match in order: addition > deletion > comment > highlight.

## Comments and threads

Comment threads are stored in **YAML frontmatter** under the `mist` key. The frontmatter is prepended on download and stripped on upload.

### Format

```yaml
---
mist:
  threads:
    - comment: "This needs a citation"
      highlight: "highlighted passage"
      author: "Alice"
      color: "#e06c75"
      created: "2026-04-09T12:00:00.000Z"
      resolved: false
      replies:
        - author: "Bob"
          color: "#61afef"
          text: "Added a citation to Smith 2024"
          created: "2026-04-09T12:30:00.000Z"
---

Document content with {==highlighted passage==}{>>This needs a citation<<} goes here.
```

### How threads connect to the document

Threads are matched to comment marks in the document by comparing the `comment` field in the frontmatter with the comment text in the body. When a highlight is present, the `highlight` field records which passage the comment refers to.

### Thread fields

| Field | Required | Description |
|-------|----------|-------------|
| `comment` | yes | The comment text (matches `{>>text<<}` in the body) |
| `highlight` | no | The highlighted passage (matches `{==text==}` in the body) |
| `author` | yes | Display name |
| `color` | yes | Author's cursor/avatar colour |
| `created` | yes | ISO 8601 timestamp |
| `resolved` | yes | Whether the thread is resolved |
| `replies` | no | Array of reply objects (author, color, text, created) |

### Standalone comments

A comment without a highlight appears as a point marker in the document:

```
Some text{>>A note about this point in the document<<} continues here.
```

### Preserving other frontmatter

Any existing YAML frontmatter keys outside `mist` are preserved through the round-trip. mist only reads and writes the `mist` key.

## Round-trip contract

The export/import cycle should produce identical output:

1. **Download** serializes: CriticMarkup marks to delimiters, threads to YAML frontmatter.
2. **Upload** parses: CriticMarkup delimiters to marks, YAML frontmatter to threads.
3. **Download again** serializes the same state.

The two downloaded files should be byte-identical. If they are not, it is a bug.

### Known edge cases

- **Substitution syntax** is rejected on import — it must be manually converted to `{--old--}{++new++}` before uploading.

## Citations and bibliography

Cite sources with Pandoc syntax in the markdown source:

| Syntax | Renders in Preview as |
|--------|-----------------------|
| `[@smith2020]` | parenthetical, e.g. (Smith & Jones 2020) |
| `@smith2020` | narrative, e.g. Smith & Jones (2020) |
| `[@smith2020, p. 5]` | with a locator |
| `[-@smith2020]` | author suppressed, year only |

Preview converts these to inline APA and lists every cited work under a References heading at the foot of the document. The editor itself keeps the raw `[@key]` text.

### The reference library

Citations resolve against BibTeX files in Google Drive (`findBibText`, `app/lib/bib.server.ts`). A room reads its library through `/docs/:id/bib`, which admits whoever the document admits, signed in or not; the local editor reads its file's through `/drive/bib`. Resolution order:

1. Any explicit `bibliography:` frontmatter path to a `.bib` file, resolved relative to the document's Drive folder (honoured first, so a deck can point at its library directly). A path to any other kind of file is ignored.
2. Otherwise a folder walk: starting at the document's folder and walking up to six ancestor folders, each folder and its `assets/` subfolder is checked for any `.bib`. Every `.bib` found on the way up is merged; where two hold the same key, the nearer copy wins.

A document with no reachable `.bib` has no library, so its citations render with the key and `n.d.` in place of the author and year.

### The @ picker

Typing `@` in the editor opens a searchable list of the library's references (author, year, title), filtered as you type; choosing one inserts `[@key]`. It works in both edit and suggest mode, and in suggest mode the inserted citation shows as a tracked addition. The picker appears only on a document with a reachable `.bib`.

## References

- [CriticMarkup spec](https://criticmarkup.com/)
- [`critic-markup` npm package](https://www.npmjs.com/package/critic-markup)
