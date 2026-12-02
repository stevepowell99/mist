# Chord registry: finish the proof in the other two modes

- Context: commit 345d18a moved every Ctrl/Cmd+Alt shortcut onto `app/lib/chord.ts` (`useChords`); checked in the running local gmist only (D, Ctrl+Alt+1 from the deck, local Help list)
- To do
  - Open a Drive-bound document and an unbound room on the deployed worker; press the chords from the editor and from a deck preview (D, Ctrl/Cmd+Alt+1, +G, +J, +M); confirm Help lists what works
  - While there, open a Drive-bound room in Live view (a6cd317, proved only in local-fs mode and an unbound room): click a table, card and SVG to confirm Split opens at the block; check Ctrl/Cmd+B and +I on a word
  - Record the modes proved in the next commit message, per the charter's aim
  - Also click a link to another site (c4822af, `openExternalLink`) in a Drive-bound room, an unbound room, the standalone `/slides` page and Present mode: it should open a new tab and leave gmist in place; proved only in the local editor and on the worker's open-file page
