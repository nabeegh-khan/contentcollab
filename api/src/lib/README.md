# api/src/lib

Code the routes and middleware share. Grouped by job:

- **Data:** `db.ts` (one pg pool), `redis.ts`, `storage.ts` (Spaces, multipart upload), `parseUpload.ts`, `validate.ts`.
- **Realtime:** `socket.ts` (Socket.IO with the Redis adapter), `realtime.ts`.
- **Versions and diff:** `versionCompare.ts`, `diff.ts` (copy of the worker's `lineDiff`, keep in step, D33), `functionDiff.ts` and `compareDiff.ts` (DigitalOcean Function with local fallback, D39).
- **Errors and logs:** `httpError.ts`, `httpStatus.ts`, `dependencyFailure.ts` (D42), `midResponse.ts`, `log.ts`, `startup.ts`, `routeLabel.ts`, `metrics.ts`.
- **Status:** `status.ts`, `replicas.ts` (reads deployment `api` with the pod's own ServiceAccount, D23).
- **Test support:** `reachable.ts`, `dbReady.ts`, `scratchDb.ts`, `logCapture.ts`, `schemaContract.ts` (the #37 checklist as catalog queries).
- `ops/`: the reads behind the Operations page, see its README.

Tests: `*.test.ts` beside each file.
