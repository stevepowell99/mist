Local gmist's "(unsaved YYYY-MM-DD HHMM)" recovery copies stay beside documents after the clash that made them is settled. Steve, 20 November 2026: "gmist is always doing that".

- **Done** (branch `recovery-copies`, 30 November 2026): `app/routes/local.recovery.ts` writes a copy only when it keeps something.
  - It writes nothing when the file on disk already holds the buffer's text, line endings aside.
  - It names an earlier copy beside the file that holds the same text, instead of writing a duplicate. So the second copy that `takeDisk` asked for after `raiseConflict` is no longer written.
  - A second copy within one minute gets a number; before, it took the earlier copy's name and overwrote it.
- **Left, and needs Steve's yes because it deletes files:** once the clash is settled, offer to delete a copy whose text the file on disk now holds in full.
  - "Holds in full" needs a definition first: identical text is safe; "every line of the copy is in the file" is not, since order and context matter.
  - Deletion would go to `.gmist-trash` beside the file (`driveTrash` in local mode), never a hard delete.
- Measured 20 November 2026 (Everything search `"(unsaved 20"`, 25 found, 25 read)
  - 3 identical to their original, line endings normalised: deleted the same day
  - 13 differ: `report-for-jo` four times in 12 minutes on 16 November (each also copied into two `causal-map-extension` worktrees), and Causal Map AGM 2026 on the shared drive
  - 9 already moved by hand into `_tmp` backup folders
  - they come in bursts: 4 in 12 minutes (16 November), 4 in 40 minutes (19 November, the Instats deck), 5 in one afternoon (14 September, rubicon-site home)
- Likely trigger, not verified: a Claude session writing the file while Steve has it open in local gmist with unsaved edits. The 19 November burst came while a session was editing the Instats deck
