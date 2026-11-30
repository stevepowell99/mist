# Document Preview switch: Suggestions / Final / Original

Steve said yes on 30 November 2026 ("Yes, queue it"), relayed by the pkm session.

- **What:** a per-viewer switch in document Preview, in hosted and local modes, like Word's markup views. It is a row of three buttons, not a dropdown.
  - **Suggestions:** today's render (`renderCriticHtml`, via `render-document.ts`).
  - **Final:** every suggestion accepted and comments dropped. Reuse `stripCritic` / `cleanPieces` (`app/lib/critic.ts`), as decks already do.
  - **Original:** the mirror: deletions kept, additions dropped, comments dropped. Add it beside `cleanPieces`, not as a second parser.
- **A view setting only:** it never changes the file. Store it with the other per-file view settings in `docs.$id.tsx`, and in the local editor's equivalent.
- **Decks:** they already render as Final in Preview and Present. Leave them alone unless the switch comes for free.
- **Check first:** the "Show editing markup" checkbox in the suggest-mode panel, and whether it overlaps.
- **Done when:**
  - it is built and has tests;
  - README and `docs/technical-architecture.md` are updated;
  - it is committed, pushed and deployed;
  - the report carries a screenshot of each of the three states.
