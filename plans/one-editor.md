# One editor: the room and local editors behave alike apart from saving

For Steve and the next session on gmist. Working plan, 1 December 2026, from an audit of both shells (`app/routes/docs.$id.tsx` with `DocumentContext`, and `app/components/PlainEditor.tsx`).

Steve, 1 December 2026: "i can't think why you'd ever want the local and remote versions to look or behave differently apart from saving."

## May differ

- Saving: Drive sync and the version chooser, against disk writes, recovery copies, Commit and the file lock
- Room features: Share, presence, cursors, connection status
- The Claude helper: local only
- Folder browsing: the Drive folder sidebar and quick open, against the local folder

## Done

| Change | Commits |
|---|---|
| One set of views: Source, Live, Split, and Deck for a deck | `0ea87c6` |
| Edit, Suggest, Final and Original in one row, per person, read-only in Final and Original | `4868050`, `c777b4e` |
| A click in Live that opens Split says so and offers Back to Live | `dc6560b` |
| The outline opens by itself for three or more entries, decks included (`useOutlineOpen`) | `3517199`, `29e7715` |

## Still to converge, smallest first

Size: S a few lines; M a new hook, prop or panel section; L a redesign.

| Area | Room editor | Local editor | Proposed | Size |
|---|---|---|---|---|
| `-` / `=` chords | Narrow or widen the editor by 5% | Absent | Local gains them | S |
| M chord | Does nothing while the comments panel is collapsed (a bug) | Always works | Always works in both | S |
| G chord on a deck | Editor to the slide shown | Go to line | Editor to the slide, as the room | S |
| Split chord on a narrow screen | Left out below 1024px | Always there | As the room | S |
| `?view=` | Read on open, written on change | Neither | As the room | S |
| Accept all / Reject all | Yes, with labels, cursor tracking, move to the next edit | Per edit only | Local gains them | S |
| Ctrl/Cmd+Enter, Ctrl/Cmd+S on a deck | Rebuilds the deck now | Save only; the deck waits | As the room | S |
| Outline current-slide highlight | Outside Present too | Present only | As the room | S |
| Spellcheck language | Follows `lang:` live | Read once at build | As the room | S |
| Preview padding | `.preview` only | Extra `px-6 py-4` | Drop the extra | S |
| Split default width | 35% (decks meant 25%, but get 35%) | 50% | 35% documents, 25% decks, fixed | S |
| Split limits | Drag 20–100%, closes past 95% | 20–80% | As the room | S |
| Settings memory | Per file (`doc-settings`), new files inherit the last | Per browser, the same for every file | Local onto `doc-settings`, key `local:<id>` | M |
| Deck follow toggles | In the panel footer, per file | Always on, no control | Local gains the toggles | S–M |
| `.`-class picker | `deck-base.css` plus the deck's own `css:` sheets | `deck-base.css` only | Local reads `css:` sheets | S–M |
| Scroll sync in Split | Two-way, by source offset | None | Pull the room's effect into a hook for both | M |
| Pasting an image | Uploads beside the file, inserts the path | Nothing | Local writes it beside the file | S–M |
| Comments panel default | Open, remembered per file, edge peek, phone sheet | Closed, per browser, no peek | As the room | S–M |
| Insert from the library | More menu and `/library` | `/library` deletes the text and does nothing | Local gains the gallery, or hides `/library` | M (S to hide) |
| Comment on slide, Present comment | Yes | No | Local gains them | M |
| Present chrome | Navbar unmounted; Help "?" stays | Navbar under an overlay; "?" hidden | One way | S |
| Asset token | Renewed before six hours | Minted once | Renew in both | S |
| PDF | Server PDF; one page per slide option | Browser print | Stays: local does not have a headless browser. Offer the option | S |

## The comment model

Decided by Steve, 1 December 2026, and built: comments are text in both editors.

- A thread is an optional highlight, then notes written straight after one another, each starting with its writer's name: `{==the words==}{>>Steve: tighten this<<}{>>Gabriele: agreed<<}`.
- Resolve deletes the thread; there is no Delete beside it, and it needs the edit link.
- One hook (`useTextThreads`) and one card (`ThreadPanel`) serve both editors; the room's `threads` map is folded into the file's `mist:` block once and then left unread.
- Existing `mist:` blocks stay in their files as written. Measured before the change: of 5,997 markdown files on both Drives, 18 held `mist:` threads, with 37 open threads, of which one (in a test file) had replies.
- Still different: the room's Live view draws a note as a marker and lists it in the panel, while the local Live view shows its words in place (`inlineComments`).
