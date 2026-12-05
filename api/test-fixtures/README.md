# api/test-fixtures

Inputs that tests read; nothing here is run by the API. `bad-migrations/1_bad_schema.sql` is a schema that breaks six lines of the #37 checklist on purpose (nullable `password_hash`, a share role `admin`, no unique `(document_id, checksum)`, no `row_version` on comments, no mentions table, tags without foreign keys). `src/lib/schemaContract.test.ts` loads it into a scratch database and expects exactly those six checks to fail and the rest to pass (#77, DB-9, TST-5).
