// Share links (ARCHITECTURE D46): the owner creates, lists and revokes them through the shares routes;
// the person who opens one redeems it, with the token in the body so it never appears in an address.
import { request } from "./client.js";

const MS_PER_SECOND = 1000;
// The largest page GET /shares allows (docs/API.md); redeemed user shares are listed too, so every page is read
const LIST_LIMIT = 100;

function sharesPath(documentId) {
  return `/documents/${encodeURIComponent(documentId)}/shares`;
}

// Resolves to the new Share, whose linkToken goes into the address; `now` is for tests
export function createLink(token, documentId, { role, seconds, now = Date.now() }) {
  const expiresAt = new Date(now + seconds * MS_PER_SECOND).toISOString();
  return request(sharesPath(documentId), {
    method: "POST",
    body: { link: true, role, expiresAt },
    token,
  });
}

function isLive(share, now) {
  return share.expiresAt === null || Date.parse(share.expiresAt) > now;
}

// The document's link shares that still open, newest first as the API orders them, over every page
export async function listLinks(token, documentId, { now = Date.now() } = {}) {
  const links = [];
  let cursor = null;
  do {
    const cursorPart = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
    const page = await request(`${sharesPath(documentId)}?limit=${LIST_LIMIT}${cursorPart}`, {
      token,
    });
    links.push(...page.items.filter((share) => share.linkToken !== null && isLive(share, now)));
    cursor = page.nextCursor;
  } while (cursor);
  return links;
}

// Deleting the link share also removes every share redeemed from it (D46)
export function revokeLink(token, documentId, shareId) {
  return request(`${sharesPath(documentId)}/${encodeURIComponent(shareId)}`, {
    method: "DELETE",
    token,
  });
}

// Resolves to { documentId, versionId }; a 404 means the link expired, was revoked or never existed
export function redeemLink(token, linkToken) {
  return request("/links/redeem", { method: "POST", body: { token: linkToken }, token });
}
