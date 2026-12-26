# Triage the Dependabot alerts on main

- Seen 30 November 2026 in the push response: "GitHub found 188 vulnerabilities on stevepowell99/mist's default branch (2 critical, 59 high, 100 moderate, 27 low)"
- List: https://github.com/stevepowell99/mist/security/dependabot
- First step: read the two critical alerts and say whether either reaches code the deployed worker or the local sidecar runs, or only dev tooling
- Also covers the older "Run npm audit on gmist and fix what it reports" task (open since 6 November 2026, merged here 1 December 2026): upgrade what can be upgraded without breaking the build, and record anything that has to wait.
