# Dev server burns about half a core while idle

Found 2026-08-20. A `npm run dev:local` session started on 18 August at 12:03 and left
running used 23.8 hours of CPU over 51 hours of wall clock, roughly 0.47 of a core,
sustained, with nobody using the browser or editing a file. The laptop ran hot for two
days. Killing the tree fixed the heat.

An idle Vite watcher should sit near zero, so something is polling rather than waiting.
Worth checking, in this order:

- The Cloudflare vite plugin and its workerd child, which is the part of this stack least
  like a plain Vite dev server.
- Whether chokidar has fallen back to polling. `usePolling` on a local NTFS path would
  explain a steady burn exactly like this one.
- Whether anything under `node_modules` is being watched.

## The local gmist (preview) did it too, 1-2 December 2026

- `vite preview --port 5173` under the GmistLocal task, started 17:14 on 1 December, had used
  63,813 CPU-seconds by 08:45 next morning: about 1.1 cores for 15.5 hours, nearly all on its
  main JS thread, without any client connected. The machine sat at 90-100% CPU and Whippet took
  45 seconds to restart instead of about 4.
- Found while tracing it: in preview, React Router's plugin still ran (preview resolves as
  command "serve"). It started a hidden child dev server whose chokidar watched the whole repo,
  2,268 files, dropping `server.watch.ignored` (so `logs/`, `build/`, `build-local/`,
  `coverage/` and `_tmp/` were all watched), plus its own config watcher (238 files): 2,505
  `fs.watch` handles in all. Every build, test run and log write in the repo cost the
  always-on preview work. `vite.config.ts` now gives preview the Cloudflare plugin alone.
- Not reproduced: a fresh preview, old config, with a document open, sat at 0.00-0.02 of a
  core for four minutes. So the trigger for the 15-hour spin is unknown; repo churn through
  those watchers is the likeliest, unproven.
- Next time one spins, profile it before stopping it. The Cloudflare plugin holds 9229, so
  `process._debugProcess` cannot open Node's inspector; start the preview with
  `--inspect=127.0.0.1:9339` instead (`_tmp/real-use.mjs` did this, untracked).
- The hub's SessionStart hook (`bin\dev-servers.ps1 -Reap`) now stops any tree over 8 hours
  old averaging a quarter of a core, and never reaps the GmistLocal tree for being idle, so a
  repeat is stopped at the first session start after its eighth hour.

`devstop` (pwsh) lists local dev servers with their age and CPU burn.
