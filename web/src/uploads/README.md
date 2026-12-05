# web/src/uploads

Uploading one or several files at once (D40). `DropZone.jsx` takes the files, `validateFile.js` checks them before sending, `runUploads.js` sends them in turn, `useUploads.js` holds the state, `UploadList.jsx` shows each file's progress and `summary.js` words the result. API calls: `../api/documents.js`. Tests: `*.test.js` and `*.test.jsx` beside each file.
