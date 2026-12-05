# api/src

The API's source. `server.ts` builds the Express app (middleware order, routes under `/api/v1`, error handler) and listens only when run directly, so tests import the app without a port.

| Folder        | Holds                                                                                  |
| ------------- | -------------------------------------------------------------------------------------- |
| `routes/`     | One router per resource, mounted in `server.ts`                                        |
| `middleware/` | Request logging, metrics, auth and role checks, error handling                         |
| `lib/`        | Shared code: database, Redis, storage (Spaces), Socket.IO, diff, logging, test helpers |
| `lib/ops/`    | The reads behind the Operations page                                                   |

Tests sit beside the file they test as `*.test.ts` and run with `npm test` in `api/` (needs PostgreSQL and Redis; see [`../README.md`](../README.md)). Routes and error shape: [`docs/API.md`](../../docs/API.md); decisions: [`docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md).
