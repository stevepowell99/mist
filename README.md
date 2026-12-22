# gmist

gmist is Causal Map's editor for collaborative markdown documents and slide decks backed by Google Drive: like Google Docs, but for `.md` and `.qmd` files. A file edited locally one day and in gmist the next is the same file. You share a file by a secret link; collaborators sign in only to pass the file's Drive sharing, then read, comment, suggest changes (CriticMarkup) or edit.

## A radical fork

gmist began as a fork of [inanimate-tech/mist](https://github.com/inanimate-tech/mist) (Matt Webb's collaborative markdown editor) but has diverged completely and no longer tracks upstream. The editor core was rewritten (CodeMirror 6 over a single `Y.Text`, replacing the TipTap/ProseMirror stack), all GitHub code was removed in favour of Google Drive as the only backend, and a full slides system was added. Treat "based on mist" as history: the architecture, the data model and the feature set are gmist's own. The structural identifier `mist` survives only where renaming would break things (the Cloudflare worker name, which fixes the live URL, and the `mist:` frontmatter key that stores comment threads).

## Features

### Documents and slides from one file

- Any `.md`/`.qmd` in Drive is a document; add `format: revealjs` (or `slides`) to the frontmatter and the same file is a slide deck.
- Views, per viewer: Source (the markdown), Live (the page as a reader sees it, with no markdown showing), Split (the source beside the page, or beside the deck) and, for a deck, Deck (the slides alone).
- The outline (a document's headings, a deck's slide list) opens by itself for a file with three or more, on a screen wide enough for it, until you close it; that choice is remembered for decks and for documents separately.
- Live view edits prose in place, panels and other boxes of prose included, suggestions and comments shown by their styling alone; a click on a table, card, diagram, picture or slide offers Edit here, which shows its markdown in place until you leave it, or Edit in Split View, with a notice that takes you back to Live; a link's address shows above it, with Edit link showing the link as written, its address selected.
- A document or deck reads the same whether opened in gmist, Obsidian or a plain editor.

### Editing

- CodeMirror 6 over a single `Y.Text` of raw markdown: the saved file is exactly what you type.
- Live multiplayer presence (cursors and who-is-on-which-slide); synchronous multi-user editing is not a goal, async review is.
- A `/` slash menu inserts structures (columns, boxes, cards, callouts, big numbers, shapes, images, speaker notes); a `.` menu autocompletes the styling classes from the deck's own CSS.
- Citations: type `@` to pick a reference from a `bibliography:` `.bib`, inserted as `[@key]` and rendered to inline APA with a reference list.
- Lists number themselves from their first item, in the editor and on the page: `1) 1) 6)` shows 1) 2) 3), and `a. a. m.` shows a. b. c.
- Footnotes in documents: `[^name]` with `[^name]: the note` on a line of its own, numbered in the editor and listed at the foot of the Preview and the PDF.

### Review

- Suggest mode records edits as CriticMarkup additions and deletions; an edit-link holder accepts or rejects them one at a time or all at once.
- One row of buttons says how you are working on a file, for you alone: Edit, Suggest and, while the text holds a suggestion, Final (every one accepted) and Original (every one rejected), as in Word. Final and Original are read-only and never change the file; every view follows them except a deck, which always shows Final.
- Comment threads written into the text itself, the same in the online and local editors: `{==the words==}{>>Name: note<<}`, replies as notes straight after, and Resolve deletes the thread.
- Comment on slide: a comment link to a deck opens in Preview; there, in Split or in Present, a reviewer comments on the slide on screen without selecting text in the editor; the note is written under that slide's heading, and the button counts the slide's open comments.

### Helper (local gmist)

- A chat panel beside a local file (the spark button in the bar, or Ctrl/Cmd+Alt+H) answers questions about the document and changes it on request: rewriting, adding, deleting or commenting on passages.
- Ask and Change, beside Send, say what it may do: on Ask it only answers and the document is left alone; on Change it can edit too. The choice is remembered.
- It applies its changes in the editor at once, highlighted for a few seconds and listed under the reply that made them; the reply's Undo, or Ctrl+Z, takes them back. In Suggesting mode they arrive as tracked changes to accept or reject.
- Each change finds its passage by its words in the document as it stands when the reply arrives, so text typed while the helper was thinking stays; a passage that has changed meanwhile is skipped and named.
- It runs Claude Code headless on this machine, on its signed-in subscription and with no tools, through the local file server. It sees the whole document and the last 20 messages of the chat, which the browser keeps per file. The online gmist does not have it.

### Slides

- An independent reveal.js deck builder with gmist's own composable "house framework": orthogonal class axes for components (`.panel`, `.cards`, `.callout`, `.chip`, `.bignums`, shapes), colour, fill (`.bg-<colour>`), border, the theme's own palette (`.accent`, `.page`, ...), shade, scale, opacity and absolute placement.
- Themes set in the frontmatter (`theme:`): causal-map, qualia, brutalist, editorial, blackboard, moonshot, handwritten, minimal. The same theme styles the document preview, so a doc reads like its deck.
- A shared library gallery drops reusable slides and images into a deck (by-id `drive:` references that resolve at render).
- One Present mode (Ctrl/Cmd+Alt+P, the Present button, or F in the deck): the chrome hides and the deck fills the window, ready to share in a call; Notes (Ctrl/Cmd+Alt+N) opens a floating speaker window that shows the time, position, current slide's notes and next slide, and steps the deck from its own keys. F goes full screen for a projector.

### Drive and sharing

- Open and browse files from Google Drive in a sidebar; edits autosave back to the file, conflict-safe (a save never writes over a newer version in Drive; when both changed, it asks which version to keep and saves the other alongside).
- Share a file by a secret link with an edit role or a suggest role; the link is not enough on its own, the reader must be signed in with a Google account the file is shared with.
- Self-hosted on Cloudflare Workers; Drive is reached through one relay Google identity, so collaborators need no gmist account.

## Tech stack

- [Cloudflare Workers](https://developers.cloudflare.com/workers/) + [Durable Objects](https://developers.cloudflare.com/durable-objects/) (backend, per-document state, SQLite persistence)
- [Cloudflare Agents SDK](https://developers.cloudflare.com/agents/) (the real-time WebSocket document agent)
- [React Router 7](https://reactrouter.com/) (SSR)
- [CodeMirror 6](https://codemirror.net/) bound to [Yjs](https://yjs.dev/) `Y.Text` via `y-codemirror.next` (the editor and the CRDT)
- [reveal.js](https://revealjs.com/) in a sandboxed iframe (the deck renderer)
- [Tailwind CSS 4](https://tailwindcss.com/) (app styling)
- TypeScript (strict), Vitest

## Getting started

Requires Node.js 22 (the version CI uses) and a Cloudflare account. gmist needs Google OAuth credentials and a session secret to reach Drive; see `.dev.vars.example` for the variables, `CLAUDE.md` ("Hosting, deploy and secrets") for the OAuth setup and the scripts that mint each secret, and `docs/technical-architecture.md` ("Auth and access") for the relay-identity model.

```bash
npm install
npm run dev          # local dev server at http://localhost:5173
npm run deploy       # build and deploy to Cloudflare Workers
```

### Commands

```bash
npm run dev          # Local development server
npm run build        # Production build
npm run deploy       # Build and deploy to Cloudflare Workers
npm run typecheck    # cf-typegen + react-router typegen + tsc
npm run lint         # ESLint
npm run test         # Vitest with coverage
```

## Project structure

```
agents/       Durable Object document agent (server-side state, relays Yjs)
app/
  components/ UI components
  lib/        Editor logic, CriticMarkup, the slides builder + runtime, Drive helpers
  routes/     File-based routing (home, docs.$id, the /drive/* endpoints)
  shared/     Types and constants shared between client and server
  styles/     deck-base.css (the house framework), classes.json, themes/
workers/      Cloudflare Worker entry point
docs/         Design system, architecture, the author grammar
plans/        Design plans as written at the time (mostly June 2026)
```

Architecture, the design notes behind each area and the author grammar are documented in `docs/`; the rules for working in this repo are in `CLAUDE.md`.

## Licence

[MIT](LICENSE)
