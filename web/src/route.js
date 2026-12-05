// Reads the page a `location.hash` asks for: the documents page, one version of one document (D28), the operations page (D31),
// or a share link (D46).
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ID_ONLY = new RegExp(`^${UUID}$`, "i");
const VERSION_ADDRESS = new RegExp(`^#/documents/(${UUID})/versions/(${UUID})$`, "i");
// A link token is base64url (the share route makes 43 characters); the length cap matches the API's
// Matches "#/link/Ab3_-x"; rejects "#/link/", "#/link/a b" and "#/link/abc/extra".
const LINK_ADDRESS = /^#\/link\/([A-Za-z0-9_-]{1,256})$/;

export function parseHash(hash) {
  if (/^#\/ops\/?$/.test(hash ?? "")) return { name: "ops" };
  const link = LINK_ADDRESS.exec(hash ?? "");
  if (link) return { name: "link", token: link[1] };
  const match = VERSION_ADDRESS.exec(hash ?? "");
  if (!match) return { name: "documents" };
  return { name: "version", documentId: match[1], versionId: match[2] };
}

export function documentHash(documentId, versionId) {
  return `#/documents/${documentId}/versions/${versionId}`;
}

export function linkHash(linkToken) {
  return `#/link/${linkToken}`;
}

export function isId(value) {
  return ID_ONLY.test(value);
}
