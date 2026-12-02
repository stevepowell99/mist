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

2026-12-02: the production build burns too, and harder. `vite preview --port 5173` (pid 36640,
under `dev-local.mjs --built`, started by the hub's `run-hidden.vbs` at 17:14 on 1 December) had
used 63,813 CPU-seconds by 08:45 next morning, about 1.1 cores sustained over 15.5 hours, and
measured 1.14 cores in a 3-second sample. `vite preview` serves a built folder and should not be
watching files, so the watcher suspects above are unlikely to be the whole story: look at what `dev-local.mjs` and the preview server
do on a timer. With the machine at 90–100% CPU, Whippet took 45 seconds to restart instead of
about 4.

`devstop` (pwsh) lists local dev servers with their age and CPU burn, and a SessionStart
hook in the hub reports any that have been running more than eight hours, so a repeat will
be visible rather than found by touch.
