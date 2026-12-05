# web/src

The React app (Vite). `main.jsx` mounts `Root.jsx`, which gates on sign-in (`api/auth.js` `me`) and shows `AuthPage` or the signed-in pages. The address is the URL hash, parsed by `route.js` and read by `useRoute.js`: the documents page, one version of one document (D28), or the Operations page (D31). `session.js` holds the signed-in user; `realtime.js` is the Socket.IO client.

| Folder | Holds |
|---|---|
| `api/` | `fetch` wrappers for the API, one file per resource, over `client.js` |
| `pages/` | Auth, documents list, one document |
| `comments/` | Comment threads and live updates |
| `versions/` | Version list, viewer, compare |
| `uploads/` | Drop zone, validation, upload queue |
| `shares/` | Share form |
| `toasts/` | Short notifications for state changes (D40) |
| `ops/` | The Operations page |

Styles: `index.css`, `app.css`. Tests (`*.test.jsx`, `*.test.js`) sit beside the code and run with `npm test` in `web/` (Vitest, set up in `test-setup.js`).
