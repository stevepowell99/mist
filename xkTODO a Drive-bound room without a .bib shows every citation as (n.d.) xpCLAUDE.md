# A Drive-bound room without a `.bib` shows every citation as (n.d.)

Reported on 22 December 2026 by the session that corrected `docs/markdown-and-criticmarkup.md`. The footnotes session passed it on, since it could not write this file. Not reproduced on screen by anyone yet.

- **Reported effect**
    - In a Drive-bound room whose document does not have a `.bib` to resolve, each `@citation` is drawn as `(n.d.)`.
    - The PDF and the local editor leave the same citation as typed.
- **The code difference (read on 22 December 2026, at commit `ad62664`)**
    - `app/lib/DocumentContext.tsx`, in the effect that fetches `/docs/<id>/bib`: `setBibLib(parseBib(await res.text()))`, whatever the response holds.
    - `app/components/PlainEditor.tsx`, the local editor: `setBibLib(raw.trim() ? parseBib(raw) : null)`, so an empty library is not set.
    - The footnotes session counted three other callers with the empty-text check; only the room's caller is without it.
- **Before fixing**
    - Reproduce it in a Drive-bound room first (it needs a signed-in session).
    - Apply the hub rule "A value with a fixed set of meanings has one spelling": the empty-library check belongs in one function which every caller uses, not in a fourth copy.
- **Done when**
    - A Drive-bound room without a `.bib` shows its citations as typed, as the PDF and the local editor do.
    - A test holds the room's caller and the local editor's to the same result for an empty response.
