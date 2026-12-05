# api/src/routes

One Express router per resource, mounted in `../server.ts` (the full contract is [`docs/API.md`](../../../docs/API.md)).

| File           | Mount                                | Does                                                              |
| -------------- | ------------------------------------ | ----------------------------------------------------------------- |
| `health.ts`    | `/health`                            | Public liveness and readiness; 503 means do not send traffic yet  |
| `metrics.ts`   | `/metrics`                           | Prometheus text; cluster-internal, the Gateway never routes it    |
| `status.ts`    | `/api/v1/status`                     | Queue depth, latency and ready replicas for the status page (D23) |
| `auth.ts`      | `/api/v1/auth`                       | Register, login                                                   |
| `documents.ts` | `/api/v1/documents`                  | Document metadata and upload                                      |
| `versions.ts`  | `.../documents/:id/versions`         | Versions of a document                                            |
| `compare.ts`   | `.../documents/:id/versions/compare` | Line diff of two text versions (D33, D39)                         |
| `shares.ts`    | `.../documents/:id/shares`           | Share a document with a role                                      |
| `links.ts`     | `/api/v1/links`                      | Expiring share links (D46)                                        |
| `comments.ts`  | `/api/v1`                            | Comments and mentions                                             |
| `tags.ts`      | `/api/v1/tags`                       | Tags                                                              |
| `export.ts`    | `/api/v1/export`                     | CSV export of metadata                                            |
| `ops.ts`       | Operations page                      | Snapshot and restart drill, operator only (D31)                   |

Tests: the `*.test.ts` beside each file.
