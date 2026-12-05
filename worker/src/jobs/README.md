# worker/src/jobs

One file per BullMQ job type. A handler takes a `Job`, returns a result, and throws to be retried (or throws `UnrecoverableError` to stop retries). `../worker.ts` maps the job name to the handler.

| Handler          | Does                                                                                         | Decision                  |
| ---------------- | -------------------------------------------------------------------------------------------- | ------------------------- |
| `ping.ts`        | Echoes its message; proves the queue end to end                                              | first job type            |
| `versionDiff.ts` | Line diff for text, per-page diff for PDF page texts; bad input fails the job                | D21 (#23)                 |
| `summarize.ts`   | Summary and suggested tags for a thread or a version diff, text capped at 100,000 characters | D22 (#26)                 |
| `sendEmail.ts`   | Share and mention emails; the link points at `https://<publicHost>/` or one version          | email notification (#210) |

Each handler has a `*.test.ts` beside it. Decisions: [`docs/ARCHITECTURE.md`](../../../docs/ARCHITECTURE.md).
