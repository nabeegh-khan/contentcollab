# functions/packages/compare/diff

The function behind `compare/diff` (#180, ARCHITECTURE D39). `index.js` is a secure web function: the platform checks the `X-Require-Whisk-Auth` header (`webSecure` in `../../../project.yml`) before the code runs; it answers 200, 400 for bad input and 413 for input too large, and its errors never carry the texts. `diff.js` is a copy of `lineDiff` from `api/src/lib/diff.ts`: keep them in step. Tests: `../../../test/`.
