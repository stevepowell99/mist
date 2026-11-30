# An outside edit to a Drive file's frontmatter or comment threads alone is saved over

Found 30 November 2026, after the save fixes (`26b4453`, `0ff8e74`). Drive documents keep their comment threads (replies, resolved, author) in the `mist:` YAML block, so this case covers comments as well as `theme:` and similar keys.

## The case, measured

- Measured with a throwaway integration test (the harness in `tests/integration/agents/document-agent-drive.test.ts`, seeded the way `importDriveFileToRoom` seeds a room). Each case ran once:
  - **Reply:** an outside edit adds a reply under a thread in `mist:` only. The tab's poll runs; an editor then types in the body and saves.
  - **Theme:** an outside edit changes `theme: a` to `theme: b` only, then the same steps.
- Both cases ended the same way:
  - Drive ends with the room's version: the reply is gone, and the theme is `a` again.
  - One write, no sibling copy, no question asked.
- An outside edit that also changes the body is not affected, since the room asks or adopts as designed. Even then an adopt does not bring Drive's threads in, so the next save writes the room's threads back (see "Why").

## Why

- Every comparison is on `stripFrontmatter` of each text (`app/lib/room-sync.ts`), so Drive's body equal to the baseline's reads as `current`. The room then moves its baseline to Drive's text (`reconcile`, case `current`) without taking anything in.
- The room's own text cannot carry the change in:
  - the `Y.Text` holds the file's own frontmatter (without `mist:`) plus the body;
  - the threads live in the `threads` Y.Map, and `adopt` never touches that map.
- The baseline at open is the seed without its `mist:` block (`lastCommitMd` = `serializeThreads(body, [], frontmatter)`), so a file's threads are not part of any baseline until the room first saves.

## The fix

- **One comparison key for a file text**, in `room-sync.ts`: the body, plus the own frontmatter (`stripMistKey(rawFrontmatter(t))`, trailing whitespace trimmed), plus a canonical form of `mist.threads` (parsed; each thread's comment, highlight, author, resolved and replies; sorted, since order follows document position).
  - Use it for Drive against the baseline, where both sides are file texts, so serialisation noise is small.
- **The room's key** comes from its `Y.Text` plus its threads map, serialised by `serializeThreads`, then the same key.
  - Risk: `useTextThreads` creates thread metadata on load with fresh timestamps (technical-architecture, "No phantom Saving"). Leave `created` out of the key or normalise it, or a room with nothing unsaved will look edited and ask needlessly. An extra question is safe but noisy.
- **The baseline at open is the whole file**, `mist:` block included.
- **`adopt` and Load Drive's version replace the room's threads** with Drive's (`deserializeThreads`), in the same `SERVER_ORIGIN` transaction as the body. Check in the running app that the comment pane and the inline highlights follow, because ids are new on every deserialise.
- **`current` means equal keys**, not equal bodies. Bodies equal but keys different means adopt when the room has nothing unsaved (body, own frontmatter and threads all at the baseline), otherwise ask.

## Tests first

- Integration tests in `document-agent-drive.test.ts`:
  - the reply case and the theme case above, each with nothing unsaved in the room and with an edit in it;
  - a Drive-for-Desktop re-upload of our own save (same key, new revision) stays silent;
  - a commented file opened and polled with nothing changed anywhere asks nothing.
- Then in the running app: a reply added in Obsidian to a commented Drive file appears in an open room, and survives the room's next save.
