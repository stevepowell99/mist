# A suggester's first typing is lost in about one stress run in seven

- **Seen:** 17 November 2026, `scripts/stress-live-suggest.py` on a Drive doc, 2 failures in about 14 runs
- **Symptom:** the first visitor (Ana) types ` [A<stamp>]` after the other two have joined; the text is in nobody's copy, hers included. The other two visitors' typing arrives.
- **Ruled out**
  - Drive overwriting the room: the sync log holds no `adopt-drive` at those times
  - Typing as such: `_tmp/first_type.py` typed as the first visitor 10 times out of 10
- **Not reproduced** in 8 further runs with the instrumentation in place
- **Not reproduced on fresh Drive files, 30 November 2026:** 3 runs out of 3, each on a new six-line file in the gmist examples folder with nobody else in the room, on the build with the save fixes (`26b4453`, `0ff8e74`). The first visitor's typing arrived every time.
  - Run 3, with the script fixes below, passed all 23 checks. Runs 1 and 2 failed only the script's own faults, since fixed:
    - the comment step selected words that the Backspace step had already turned into a suggestion, so on a fresh file it selected nothing and the toolbar stayed hidden;
    - the Synced check read a status cut to 60 characters, which a long file name pushed "SYNCED" out of;
    - the sync-log check did not know `reopen`, which an open of the same file now logs.
  - Since 17 November: 2 misses in about 25 runs, both on the old 56,000-character file with Steve's tab in it.
- **Instrumentation left in the script:** on a miss it prints focus, cursor, active element before and after, and saves `_tmp/a_lost.png`
- **Suspects, untested**
  - keyboard focus taken from the editor when a second visitor joins (a panel or avatar re-render)
  - the test file itself: 56,000 characters, one 1,500-character line, broken markup from earlier runs, and Steve's own tab in the room
- **Next:** if it recurs, read the printed focus state. Otherwise close this task after a few more runs without a miss, or move it to `xkLATER`; the old file is the remaining suspect.
