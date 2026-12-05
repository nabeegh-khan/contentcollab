# api/src/middleware

Express middleware, in the order `../server.ts` applies it: `logger.ts` (one JSON line per request, OBS-1), `metrics.ts` (request count and duration by matched route, OBS-4), then per route `requireAuth.ts`, `requireRole.ts` (role on a document) and `requireOpsAdmin.ts` (ids in `OPS_ADMIN_USER_IDS`, D31). `dependencyUnavailable.ts` turns an outage of PostgreSQL or Redis into a sentence and a retry hint (D42); `errorHandler.ts` is last and produces the error shape of [`docs/API.md`](../../../docs/API.md).

Tests: `*.test.ts` beside each file; `observability.test.ts` and `errorPaths.test.ts` cover several together.
