// Role names as people read them, and the one-line meaning under a role select (D50, docs/ROLES.md).
// The API sends and accepts the lower-case values; only the text shown changes.
const LABELS = { owner: "Owner", editor: "Editor", commenter: "Commenter", viewer: "Viewer" };

// Read from the requireRole lists in api/src/routes: shares (users and links) are owner-only
export const ROLE_HINT =
  "Viewer: open and download. Commenter: also comment and reply. Editor: also upload new versions. Only the owner can share.";

export function roleLabel(role) {
  return LABELS[role] ?? role;
}
