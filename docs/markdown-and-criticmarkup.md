# Markdown and CriticMarkup

Which markdown and CriticMarkup gmist reads and draws, and how a document's text, suggestions and comments are kept in one file. Written for developers working on gmist and for authors who edit its files by hand.

## The file

A document is the text of one markdown file: its frontmatter, its body, every suggestion and every comment with its replies. gmist does not keep any part of a document outside that text. The editor is CodeMirror over a single `Y.Text` of raw markdown, so the markdown characters you type (`**bold**`, `# heading`, `{++added++}`) are the characters saved in the file, whichever view you type them in. How a file is written back, and what gmist changes in it, is under [Round trip](#round-trip).

## Markdown

### Not rendered

- LaTeX, definition lists and Obsidian's `%%comments%%`, `#tags` and block ids show as typed.

### Web and email addresses

An address is a link to itself, written in either of two ways:

- between angle brackets, `<https://example.org/page/>` or `<name@example.org>` (an autolink)
- bare, as GitHub's markdown allows: `https://example.org/page/`, `www.example.org` or `name@example.org`. A full stop, comma or closing bracket after the address is not part of it.

Preview, Split and the PDF show either as a link to that address, a `www.` address as an `http://` link and an email address as a `mailto:` link. Live view shows the address in the link colour, without any brackets; with the caret in or just after it, the tooltip offers the address to follow and Edit link, which selects the address (and shows an autolink's brackets again). A footnote whose note is only an address, `[^github]: https://example.org/plugins`, shows in Live view as the note's number followed by the address as a link. A link whose words are an address, `[https://example.org/](https://example.org/)`, shows its words, as any link does.

Live view links what the editor's parser reads as an address, which covers `http://`, `https://`, `www.` and email addresses. Preview and the PDF also link a bare `ftp://` address and one without a dot in its host (`https://localhost:3000/`); Live view shows those as typed.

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

Suggested edits and comments use [CriticMarkup](https://criticmarkup.com/), a plain-text convention for tracking changes in markdown files. gmist reads all five types, through one grammar (`criticSpans` in `app/lib/critic.ts`) which the editor, Preview, the PDF and the deck build share.

| Type | Syntax | Example |
|------|--------|---------|
| Addition | `{++ ++}` | `{++new text++}` |
| Deletion | `{-- --}` | `{--removed text--}` |
| Substitution | `{~~ ~> ~~}` | `{~~old text~>new text~~}` |
| Highlight | `{== ==}` | `{==highlighted passage==}` |
| Comment | `{>> <<}` | `{>>Steve: this needs a citation<<}` |

Additions, deletions and substitutions are suggestions. Highlights and comments make up comment threads (see [Comments](#comments)).

### Suggest mode

In Suggest mode, typing and deleting write CriticMarkup instead of changing the text (`suggestEdit` in `app/lib/cm-suggest.ts`):

- **Typing** inserts an addition (`{++new text++}`). Typing inside an addition, at either edge of one, or at the end of a substitution's new text extends it.
- **Deleting** marks the text as a deletion (`{--deleted text--}`), which stays visible, struck through. A deletion that touches another merges with it.
- **Deleting inside an addition** removes the added text as an ordinary edit; deleting all of an addition's text removes the addition.
- **Deleting text already struck through** leaves it as it is and moves the caret past it.
- **Replacing a selection** writes `{--old--}{++new++}`.
- **Typing inside struck text, a substitution's old text, a highlight or a comment** goes beside the span, never into it: before the span when the caret is at the start of its text, after it otherwise. A highlight and its comment count as one span here, so the pair stays together.
- **A selection that crosses existing markup** has only its unmarked text struck through; the spans it crosses stay as they are.
- **Pasted text that already holds CriticMarkup** goes in as it is.

The mode belongs to each person on each file: it is not shared with the room and is not written into the file. The selection toolbar's Delete, Replace and Insert write the same markup in Edit mode too (`app/lib/cm-selection-toolbar.ts`).

### Accept and reject

Each suggestion can be accepted or rejected (`app/lib/cm-suggestion-actions.ts`):

- **Accept an addition**: the delimiters are removed and the text stays. **Reject**: the text is removed.
- **Accept a deletion**: the text is removed. **Reject**: the delimiters are removed and the text stays.
- **Accept a substitution**: the new text stays. **Reject**: the old text stays.

In a room, the Edits list in the comments panel offers Accept and Reject on each suggestion, and Accept all and Reject all, to someone with edit rights (`SuggestionList.tsx`). A comment written beside a suggestion, with only spaces or tabs between them, is resolved with it. The local editor's review panel offers Accept and Reject on each suggestion.

Final and Original show the text with every suggestion accepted or rejected, without changing it (`cleanPieces` and `stripCritic` in `critic.ts`). Decks always render Final; the document PDF shows the suggestions marked up.

### Limits

- **Spans do not nest.** A span written inside another is read as part of the outer span's text, its delimiters included. gmist's own edits never put one span inside another.
- A suggestion can cover several paragraphs. A heading, table or list inside it renders as itself in Preview and Split (`renderCriticHtml`).

## Comments

A comment thread is text in the body, written beside the words it is about: an optional highlight over those words, then one or more comments written straight after one another, with nothing between them.

```
{==the words==}{>>Steve: tighten this<<}{>>Gabriele: agreed<<}
```

- **The first comment opens the thread and the rest are its replies** (`textThreads` in `app/lib/cm-comments.ts`). A reply is written straight after the thread's last comment.
- **Each comment starts with its writer's name and a colon**, then its words on one line (`commentNote`). Both editors ask for a name once per browser; someone who skips the prompt writes comments without a name. A `<<}` typed in the words is written `<< }`, since it would otherwise end the comment.
- **A comment without a highlight is a point comment**, about the place where it is written: `Some text{>>Ann: a note on this point<<} continues here.`
- **A selection that crosses a suggestion or another comment** gets a point comment after it, because gmist does not write markup inside other markup.
- **Two threads must not touch.** A comment written straight after another thread's last comment reads as a reply to it, so gmist puts a space between a new point comment and a thread it would otherwise join. Do the same when writing comments by hand.
- **A comment on a whole slide** (Comment on slide, over a deck) is a point comment on a line of its own, straight after the slide's heading and below any comments already there (`slideCommentChange`).
- **Resolve deletes the thread**: every comment in it is removed and the highlight is unwrapped back to the plain words (`resolveChange`). A thread's history is the file's own, in Drive's versions or in git. There is no resolved state, and no record of a thread outside the text, so a thread moves with every edit around it, in a room and on disk alike.
- **Comments do not appear in Preview, the PDF or a deck.** The comments panel shows each thread as a card with Reply and Resolve (`ThreadPanel.tsx`).
- `scripts/gmist-bot.mjs` reads threads the same way and signs its comments `Claude:`.

### A `mist:` block in an older file

A file saved by an earlier version of gmist may carry a `mist:` block in its frontmatter, holding the comment threads which that version kept there (fields such as `comment`, `author`, `resolved` and `replies`). gmist keeps the block in the file as written and does not read it, so those threads do not show in the comments panel. A save from a tab still running that earlier version, which would otherwise overwrite the block, has the room's own copy of it put back (`keepMistBlock` in `app/lib/thread-serialization.ts`).

## Round trip

In a room, every save, Download (in the Share menu) and file opened as a new document from the home page passes the text through `fileText` (`app/lib/thread-serialization.ts`): the frontmatter exactly as written, every key of it kept, then a blank line, then the body. Downloading a document, opening the download as a new document and downloading that again gives the same file, byte for byte. If it does not, that is a bug. The local editor writes its text to the file without passing it through `fileText`.

gmist changes a file in two ways:

- **Line endings.** The text in the editor has LF line endings only, so a file with CRLF endings is read as LF (`driveRead` in `app/lib/google.server.ts`, and the room's seed). A local file is written back in the endings it already had (`scripts/localfs-server.mjs`); a Drive file and a download are written with LF.
- **The blank line after the frontmatter**, in a room. Where text follows the frontmatter's closing `---` directly, `fileText` puts a blank line between them.

## Citations and bibliography

Cite sources with Pandoc syntax in the markdown source:

| Syntax | Renders as |
|--------|------------|
| `[@smith2020]` | parenthetical, e.g. (Smith & Jones 2020) |
| `@smith2020` | narrative, e.g. Smith & Jones (2020) |
| `[@smith2020, p. 5]` | with a locator |
| `[-@smith2020]` | author suppressed, year only |

The file keeps each citation as typed. Where the document has a library, Preview, Split and the PDF render each citation as inline APA and list the cited works which the library holds under a References heading at the foot of the document; Live view shows the same inline text in place of the citation (`app/lib/citations.ts`). A key which the library does not hold renders as `(n.d.)`, without an author.

### The reference library

Citations resolve against BibTeX files in Google Drive (`findBibText`, `app/lib/bib.server.ts`). A room reads its library through `/docs/:id/bib`, which admits whoever the document admits, signed in or not; a room without a Drive folder does not have a library. The local editor reads its file's library through `/drive/bib`. Resolution order:

1. Any `bibliography:` frontmatter path to a `.bib` file, resolved relative to the document's Drive folder (honoured first, so a deck can point at its library directly). A path to any other kind of file is ignored. In local mode an absolute path is accepted too.
2. Otherwise gmist looks upwards: the document's folder and up to five folders above it, six in all, each with its `assets/` subfolder, are checked for any `.bib`. Every `.bib` found on the way up is merged; where two hold the same key, the nearer copy wins.

Where no `.bib` can be found, or those found hold no entries, the document does not have a library and its citations stay as typed, in every view and in the PDF (`bibLibrary` in `app/lib/citations.ts`).

### The @ picker

Typing `@` in the editor opens a searchable list of the library's references (author, year, title), filtered as you type; choosing one inserts `[@key]` (`app/lib/cm-citations.ts`). It works in both edit and suggest mode, and in suggest mode the inserted citation shows as a tracked addition. The picker appears only on a document with a reachable `.bib`.

## References

- [CriticMarkup spec](https://criticmarkup.com/)
