# worker/src/lib

Pure functions the job handlers call. No storage and no database.

- `diff.ts`: `lineDiff` (longest common subsequence over lines) and `pageDiff` (pages compared by position). Refuses input over 4,000,000 table cells or 2,000,000 characters with `DiffTooLargeError` (ARCHITECTURE D21).
- `summary.ts`: the `SummaryProvider` interface, a stub for tests and local runs, Claude through the official SDK chosen by `SUMMARY_PROVIDER`, and `checkReply`, which accepts a reply only within 1,000 summary characters and 5 tags of 40 characters (D22).
- `fixtures/`: sample inputs for the diff tests.

Tests: `diff.test.ts`, `summary.test.ts`.
