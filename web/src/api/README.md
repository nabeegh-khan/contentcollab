# web/src/api

The browser's calls to the API (`/api/v1`). `client.js` is the one `fetch` wrapper: JSON in and out, and an `ApiError` carrying the status and the error body of [`docs/API.md`](../../../docs/API.md). The other files add one resource each: `auth.js`, `documents.js`, `versions.js`, `shares.js`, `comments.js`. No component calls `fetch` directly. Tests: `*.test.js` beside each file.
