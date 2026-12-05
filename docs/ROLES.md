# Roles on a document

Every document has one owner (the user who created it). The owner shares it with other users, or by an expiring link, as a Viewer, a Commenter or an Editor. Each role can do everything the role above it in this table can, and more. The API checks the role on every request (`api/src/middleware/requireRole.ts`); the web client only hides what a role cannot use.

| Role      | What it can do                                                                                            |
| --------- | --------------------------------------------------------------------------------------------------------- |
| Viewer    | Open the document, see and download every version, compare two versions, read the comments.               |
| Commenter | Also add comments and replies, and resolve or reopen a thread it started.                                 |
| Editor    | Also upload a new version, revert to an older version, and rename or retag the document.                  |
| Owner     | Also share with a user or by link, change or revoke a share, delete the document, and delete any comment. |

Any author can edit or delete their own comment. Only the owner can share: the share routes accept the Owner role alone, and the roles a share or link can give are Editor, Commenter and Viewer (the link card on the document page offers Commenter or Viewer).

Source: the `requireRole(...)` lists in `api/src/routes/` (documents, versions, compare, comments, shares), checked 5 December 2026.
