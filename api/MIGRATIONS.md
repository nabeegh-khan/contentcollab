# api/migrations (notes)

The folder `api/migrations/` holds versioned schema changes, run by `node-pg-migrate` (CON-5: `init.sql` runs only on an empty data directory; after that the schema changes here). The file name starts with a millisecond timestamp, which is the run order. Each file exports `up` and, where it can be undone, `down`.

| File | Change |
|---|---|
| `1794275662371_init.js` | The first schema: users, documents, document versions, shares, comments, tags |
| `1795101741000_document_versions_reverted_from.js` | Adds `reverted_from` to `document_versions` (which version a revert came from) |
| `1795300000000_ops_drills.js` | The audit table of the Operations page's restart drills (ARCHITECTURE D31); expand only |

Changes are expand-only so the old and the new API can run side by side during a rolling update (D24). `scripts/migration-compat.mjs` and the `ci-migrate-check` job check this; `api/test-fixtures/bad-migrations/` holds a schema that must fail six checks of the schema checklist.
