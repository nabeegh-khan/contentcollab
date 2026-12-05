# api/src/lib/ops

What the Operations page shows (ARCHITECTURE D31 and later rows). Each file reads one source with a time limit; a failed read is null plus a reason, never an error for the whole page (`snapshot.ts`).

| File                                                    | Card                                                                          | Row                |
| ------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------ |
| `live.ts`, `snapshot.ts`                                | The real reads (Kubernetes, Prometheus, PostgreSQL) and the combined snapshot | D31                |
| `containers.ts`, `nodes.ts`, `workloads.ts`, `hpa.ts`   | Pods, nodes, desired against ready, autoscaler                                | D31, D35, D43      |
| `traffic.ts`, `series.ts`                               | Request rate, p50, p95, errors; CPU and memory per pod                        | D31                |
| `database.ts`, `replication.ts`, `disk.ts`, `volume.ts` | PostgreSQL, standbys, disk use, reclaim policy                                | D41, D45, D47, D35 |
| `backup.ts`, `alerts.ts`, `events.ts`, `logs.ts`        | Nightly backup, alert table, Kubernetes events, request lines                 | D30, D35, D31      |
| `sessions.ts`, `functions.ts`                           | Open WebSocket sessions, serverless function calls                            | D38, D39           |
| `drill.ts`, `drillStore.ts`                             | The restart drill and its audit row                                           | D31                |
| `quantity.ts`                                           | Kubernetes quantities as numbers                                              | D31                |

Tests: `*.test.ts` beside the file; `database.db.test.ts` and `sessions.redis.test.ts` need PostgreSQL or Redis.
