# Size an include directive for course decks (estimate only, do not build)

- Asked by the Garden teaching-pack work, 30 November 2026 (Steve agreed to ask)
- Why
    - teaching courses are built from one-slide files in the slide library (`19d-slides-and-images\slides\`, the folder the library gallery reads)
    - today a script, `19aCMgarden\build_courses.py`, splices them into a built deck; a suggestion or comment made on the built deck in gmist cannot flow back to the library slide, so the script refuses to overwrite a built deck changed since it was built
    - an include resolved at render would leave one copy and let the course file be the deck itself
- Proposed syntax: `::: {.include src="drive:<id>"}` `:::`, or the existing comment form `<!-- include: <library slide name> -->`
- Questions to answer, each with an effort estimate in days
    - render: splice the included file's text before `applyGrammar`, online (Drive) and local (sidecar); the access rule for an included file (library subtree only, as `isInLibrary` does for images?)
    - editing: what Live and Split show for an included slide; whether a click can open the library file at that slide
    - comments and suggestions on an included slide: where they are stored, and whether they reach the library file
    - print-to-PDF and the outline (slide numbers, hidden slides) with includes
    - the library gallery: insert as an include instead of a copy, as an option
- Report: the estimate and the riskiest part, in this file; the Garden session switches `build_courses.py` to includes only if it is small
