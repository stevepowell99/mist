# Sign in to gmist again, so Drive-bound checks can run

- **What:** the saved sign-in that Claude's live tests of gmist use has expired (noted 22 December 2026), so releases are not seen in a Drive-bound document.
- **Do:** start a gmist session and say "gmist live test"; it will ask you for the sign-in (skill `gmist-live-test`).
- **Then:** that session runs the open "not yet seen in a Drive-bound room" checks (footnotes, headings and format buttons, deck stage, keyboard chords, clicks in Live view, folded drawing code) and deletes this file.
