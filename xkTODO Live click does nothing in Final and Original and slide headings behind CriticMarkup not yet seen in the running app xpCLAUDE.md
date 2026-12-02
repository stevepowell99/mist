# Live-view click and slide headings behind CriticMarkup: not yet seen in the running app

- What shipped 2 December 2026 (commits `097f6a7`, `7eb1419` on `main`, live as worker version `282bb3af`):
    - In Final and Original, a click on a drawn table, slide or other component does nothing (never jumps to Split). In Edit and Suggest it still offers "Edit here" or "Edit in Split View".
    - A heading that opens or closes a suggestion (`{++## Title`) starts a slide in Live view and in the library's slide count, names its slide, and counts for "Comment on this slide". A suggestion split across slides shows each slide's own part marked up.
- Proved: typecheck, full vitest (83 files). Not proved: the running app, in any mode (Drive-bound, unbound, local-fs).
- Checks, once Steve's local gmist is on the new build:
    - Live view, Final: click a drawn table, slide card and diagram; no panel or Split opens. Same in Original.
    - Live view, Edit and Suggest: the click still offers "Edit here" / "Edit in Split View".
    - A deck with a `{++## Title` heading: Live cards, the library thumbnail count and the slide's title agree with the deck.
    - Run each in a Drive-bound room, an unbound room and local-fs mode; the commit that closes this names which.
- Delete this file once the checks have been seen working.
