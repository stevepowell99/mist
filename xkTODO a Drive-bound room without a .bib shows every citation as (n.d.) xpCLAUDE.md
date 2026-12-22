# A Drive-bound room without a `.bib` shows every citation as (n.d.)

Fixed and deployed on 22 December 2026 (commit c403cf7); not yet seen on screen in a Drive-bound room.

- **The fix**
    - `bibLibrary(text)` in `app/lib/citations.ts` returns null when the text holds no entries, and is the only way a library is made: the room (`DocumentContext.tsx`), the local editor, `/print` and `/slides` all call it.
    - `tests/unit/lib/citations.test.ts` covers it; the unit suite and the typecheck passed; the live worker serves the chunk that holds it.
- **Left to see**
    - Two throwaway files in the gmist examples folder (`19c-slides`, hello@ Drive):
        - `gmist-test-citations-without-library.md` (id `1pk0juxIzxbo8-PRtGdX4dqxIZsQoHWcL`), whose `bibliography:` names the second file
        - `gmist-test-empty-library.bib` (id `1yxBJHNePZowROQvADWqkaqBoc4_WuPG3`), which holds a comment and no entries
    - Open the first through `/open?file=<id>` on the deployed worker, signed in: in Live and in Preview, `[@smith2020]` and `@jones2019` must show as typed, not as `(n.d.)`.
    - Then trash both files and delete this task.
