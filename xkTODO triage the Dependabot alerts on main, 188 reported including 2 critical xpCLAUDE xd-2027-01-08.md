# Triage the Dependabot alerts on main

- Seen 30 November 2026 in the push response: "GitHub found 188 vulnerabilities on stevepowell99/mist's default branch (2 critical, 59 high, 100 moderate, 27 low)"
- List: https://github.com/stevepowell99/mist/security/dependabot
- Critical alerts, read 29 December 2026 (three open; the Vite one arrived after the 30 November count):
  - 232, vite, GHSA-p4f5-76q4-ffq7 (network-exposed dev server runs code), raised 17 December: **fixed** in commit 9b4f835 (Vite 7.3.8, which also clears the other Vite 7 advisories). Dev tooling only; our dev server and `vite preview` listen on loopback (`::1`)
  - 67, vitest, GHSA-5xrq-8626-4rwp: dev tooling only, and only while the Vitest UI or browser mode runs, which we do not use
    - Fix: `vitest` and `@vitest/coverage-v8` to `^4.1.12`, which also clears the `@vitest/mocker` moderates (GHSA-82fw-gwwq-j7x9, GHSA-qxg6-89mg-rqv8)
    - Blocked: npm 10.9.9 fails the install with "Cannot read properties of null (reading 'edgesOut')" in arborist, through `npm install -D` and through editing `package.json` then `npm install`. Next: try a newer npm, and check that CI's `npm ci` accepts the lockfile it writes
  - 177, proxy-addr, GHSA-jqcg-44mw-7w3h, runtime scope: `agents` → `@modelcontextprotocol/sdk` → `express` 5.2.1 → `proxy-addr` 2.0.7, fixed in 2.0.8
    - Check first whether the worker bundle holds express at all; the flaw matters only to an Express app that trusts a proxy subnet
    - Likely fix: a lockfile bump (`npm update proxy-addr`), then build and deploy
- `npm audit` after the Vite upgrade: 58 (4 critical, 38 high, 10 moderate, 6 low)
- Also covers the older "Run npm audit on gmist and fix what it reports" task (open since 6 November 2026, merged here 1 December 2026): upgrade what can be upgraded without breaking the build, and record anything that has to wait.
