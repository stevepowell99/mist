# Stop deck asset paths reaching outside the deck folder

Found 28 October 2026 while scoping the asset token (commit `ac4d753`).

`/drive/asset` resolves a deck's relative path by walking up from the deck's folder and checks only the deck's own Drive sharing. A signed-in user who can open one deck can therefore ask for `../` paths and read files above or beside that deck's folder, which that user's own sharing might not grant.

Fix: after resolving a path to a file id, check the requesting user's access to that file (`canAccessFile` with their email), or refuse any path that resolves outside the deck's folder tree and the shared library folder. Check that decks which legitimately use `../img/` paths still load.

The same class, to fix with the same resolver (one path resolver confined to what the viewer may read, used by all four):

- `/drive/resolve` walks `..` the same way.
- A document's `bibliography:` paths (`findBibText`): limited to `.bib` files since 4 December 2026 (commit `576b8a1`), but `../` still reaches any `.bib` the relay's Drive holds, now for anyone-with-link visitors too (`/docs/:id/bib`).
  - The bib folder walk climbs six ancestors by design: the Garden's library sits at the Causal Map root. Any confinement has to keep that working.
- `/drive/bib` takes a bare folder id from the request, so any signed-in Google account can read the `.bib` files of any folder it can name. Only the local editor still uses it.
