# worker/src

Source of the background worker (see [`../README.md`](../README.md) for what it does and how to run it).

| File        | Job                                                                                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `worker.ts` | Starts the BullMQ `Worker`, maps job names to handlers, serves `/health` on `WORKER_PORT` (default 3001), concurrency `WORKER_CONCURRENCY` (default 2) |
| `queue.ts`  | The one queue, `contentcollab`. Nothing adds jobs today (ARCHITECTURE D33, D39); the API only reads its length for the Operations page                 |
| `redis.ts`  | Redis connection from `REDIS_HOST` and `REDIS_PORT`, same variables as the API                                                                         |
| `jobs/`     | One handler per job type                                                                                                                               |
| `lib/`      | Pure helpers the handlers call (diff, summary)                                                                                                         |

Adding a job type is one file in `jobs/` plus one entry in the handler map in `worker.ts` (D10). Tests sit beside the code as `*.test.ts` and run with `npm test` in `worker/`.
