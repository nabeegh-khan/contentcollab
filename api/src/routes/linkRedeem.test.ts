// POST /links/redeem (D46): an unexpired link becomes the caller's own share, with the link's role and expiry.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import jwt from "jsonwebtoken";
import request from "supertest";
import app from "../server.js";
import { pool } from "../lib/db.js";
import { requireDatabase } from "../lib/dbReady.js";
import { requireServices } from "../lib/reachable.js";
import { HTTP_BAD_REQUEST, HTTP_NOT_FOUND, HTTP_OK, HTTP_UNAUTHORIZED } from "../lib/httpStatus.js";

const secret = "link-redeem-test-secret-not-used-outside-tests";
const previousSecret = process.env.JWT_SECRET;
const createdUserIds: string[] = [];
const createdDocumentIds: string[] = [];
const HOUR_MS = 3_600_000;
const HTTP_NO_CONTENT = 204;
const TOKEN_BYTES = 32; // as the share route makes them
const POSTGRES_PORT = 5432;
const WAIT_MS = 1000;

async function createUser(): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, display_name)
     VALUES ($1, $2, $3) RETURNING id`,
    [`redeem-${randomUUID()}@example.com`, "test-only-hash", "Redeem Test User"],
  );
  const id = result.rows[0]!.id;
  createdUserIds.push(id);
  return id;
}

// A document with an owner share and one current version, as the upload route leaves it
async function createDocument(ownerId: string): Promise<{ documentId: string; versionId: string }> {
  const doc = await pool.query<{ id: string }>(
    "INSERT INTO documents (title, owner_id) VALUES ($1, $2) RETURNING id",
    ["Redeem Test Document", ownerId],
  );
  const documentId = doc.rows[0]!.id;
  createdDocumentIds.push(documentId);
  await pool.query("INSERT INTO shares (document_id, user_id, role) VALUES ($1, $2, 'owner')", [
    documentId,
    ownerId,
  ]);
  const version = await pool.query<{ id: string }>(
    `INSERT INTO document_versions (document_id, number, object_key, filename, content_type, size, checksum, uploaded_by)
     VALUES ($1, 1, $2, 'a.txt', 'text/plain', 1, 'x', $3) RETURNING id`,
    [documentId, `test/${randomUUID()}`, ownerId],
  );
  const versionId = version.rows[0]!.id;
  await pool.query("UPDATE documents SET current_version_id = $2 WHERE id = $1", [
    documentId,
    versionId,
  ]);
  return { documentId, versionId };
}

async function createLink(
  documentId: string,
  role: string,
  expiresAt: Date | null,
): Promise<{ id: string; token: string }> {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  const result = await pool.query<{ id: string }>(
    "INSERT INTO shares (document_id, link_token, role, expires_at) VALUES ($1, $2, $3, $4) RETURNING id",
    [documentId, token, role, expiresAt],
  );
  return { id: result.rows[0]!.id, token };
}

async function shareOf(documentId: string, userId: string) {
  const result = await pool.query<{ role: string; expires_at: Date | null }>(
    "SELECT role, expires_at FROM shares WHERE document_id = $1 AND user_id = $2",
    [documentId, userId],
  );
  return result.rows[0] ?? null;
}

function bearer(userId: string): string {
  return `Bearer ${jwt.sign({}, secret, { subject: userId, expiresIn: "24h" })}`;
}

function redeem(userId: string | null, body: unknown) {
  const call = request(app).post("/api/v1/links/redeem");
  if (userId) call.set("Authorization", bearer(userId));
  return call.send(body as object);
}

beforeAll(async () => {
  process.env.JWT_SECRET = secret;
  await requireServices(
    [
      {
        name: "PostgreSQL",
        host: process.env.DB_HOST ?? "localhost",
        port: Number(process.env.DB_PORT ?? POSTGRES_PORT),
      },
    ],
    WAIT_MS,
  );
  await requireDatabase(pool, WAIT_MS);
});

afterAll(async () => {
  try {
    if (createdDocumentIds.length > 0) {
      await pool.query("DELETE FROM documents WHERE id = ANY($1::uuid[])", [createdDocumentIds]);
    }
    if (createdUserIds.length > 0) {
      await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [createdUserIds]);
    }
  } finally {
    await pool.end();
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

describe("POST /links/redeem", () => {
  it("gives the caller the link's role and expiry, and answers the document and its current version", async () => {
    const owner = await createUser();
    const guest = await createUser();
    const { documentId, versionId } = await createDocument(owner);
    const expiresAt = new Date(Date.now() + HOUR_MS);
    const link = await createLink(documentId, "commenter", expiresAt);

    const response = await redeem(guest, { token: link.token });

    expect(response.status).toBe(HTTP_OK);
    expect(response.body).toEqual({ documentId, versionId });
    const share = await shareOf(documentId, guest);
    expect(share?.role).toBe("commenter");
    expect(share?.expires_at?.getTime()).toBe(expiresAt.getTime());
  });

  it("lets the caller read the document afterwards", async () => {
    const owner = await createUser();
    const guest = await createUser();
    const { documentId } = await createDocument(owner);
    const link = await createLink(documentId, "viewer", new Date(Date.now() + HOUR_MS));

    const before = await request(app)
      .get(`/api/v1/documents/${documentId}`)
      .set("Authorization", bearer(guest));
    await redeem(guest, { token: link.token });
    const after = await request(app)
      .get(`/api/v1/documents/${documentId}`)
      .set("Authorization", bearer(guest));

    expect(before.status).toBe(HTTP_NOT_FOUND);
    expect(after.status).toBe(HTTP_OK);
  });

  it("answers 404 for an expired link and grants nothing", async () => {
    const owner = await createUser();
    const guest = await createUser();
    const { documentId } = await createDocument(owner);
    const link = await createLink(documentId, "viewer", new Date(Date.now() - HOUR_MS));

    const response = await redeem(guest, { token: link.token });

    expect(response.status).toBe(HTTP_NOT_FOUND);
    expect(response.body.error).toBe("Link Not Found");
    expect(response.body.code).toBe("NOT_FOUND");
    expect(await shareOf(documentId, guest)).toBeNull();
  });

  it("answers 404 for a token that does not exist", async () => {
    const guest = await createUser();

    const response = await redeem(guest, { token: randomBytes(TOKEN_BYTES).toString("base64url") });

    expect(response.status).toBe(HTTP_NOT_FOUND);
    expect(response.body.error).toBe("Link Not Found");
  });

  it("answers 404 for a revoked link", async () => {
    const owner = await createUser();
    const guest = await createUser();
    const { documentId } = await createDocument(owner);
    const link = await createLink(documentId, "viewer", new Date(Date.now() + HOUR_MS));
    await pool.query("DELETE FROM shares WHERE id = $1", [link.id]);

    const response = await redeem(guest, { token: link.token });

    expect(response.status).toBe(HTTP_NOT_FOUND);
    expect(response.body.error).toBe("Link Not Found");
  });

  it("removes the redeemed share when the owner revokes the link", async () => {
    const owner = await createUser();
    const guest = await createUser();
    const { documentId } = await createDocument(owner);
    const link = await createLink(documentId, "viewer", new Date(Date.now() + HOUR_MS));
    await redeem(guest, { token: link.token });

    const revoke = await request(app)
      .delete(`/api/v1/documents/${documentId}/shares/${link.id}`)
      .set("Authorization", bearer(owner));

    expect(revoke.status).toBe(HTTP_NO_CONTENT);
    expect(await shareOf(documentId, guest)).toBeNull();
  });

  it("keeps a live share the caller already has, so a link never lowers or raises it", async () => {
    const owner = await createUser();
    const editor = await createUser();
    const { documentId } = await createDocument(owner);
    await pool.query("INSERT INTO shares (document_id, user_id, role) VALUES ($1, $2, 'editor')", [
      documentId,
      editor,
    ]);
    const link = await createLink(documentId, "viewer", new Date(Date.now() + HOUR_MS));

    const response = await redeem(editor, { token: link.token });

    expect(response.status).toBe(HTTP_OK);
    const share = await shareOf(documentId, editor);
    expect(share?.role).toBe("editor");
    expect(share?.expires_at).toBeNull();
  });

  it("replaces an expired share of the caller with the link's role and expiry", async () => {
    const owner = await createUser();
    const guest = await createUser();
    const { documentId } = await createDocument(owner);
    await pool.query(
      "INSERT INTO shares (document_id, user_id, role, expires_at) VALUES ($1, $2, 'viewer', $3)",
      [documentId, guest, new Date(Date.now() - HOUR_MS)],
    );
    const expiresAt = new Date(Date.now() + HOUR_MS);
    const link = await createLink(documentId, "commenter", expiresAt);

    const response = await redeem(guest, { token: link.token });

    expect(response.status).toBe(HTTP_OK);
    const share = await shareOf(documentId, guest);
    expect(share?.role).toBe("commenter");
    expect(share?.expires_at?.getTime()).toBe(expiresAt.getTime());
  });

  it("answers 401 without a sign-in", async () => {
    const response = await redeem(null, { token: "anything" });

    expect(response.status).toBe(HTTP_UNAUTHORIZED);
  });

  it("answers 400 without a token in the body", async () => {
    const guest = await createUser();

    const response = await redeem(guest, {});

    expect(response.status).toBe(HTTP_BAD_REQUEST);
    expect(response.body.code).toBe("VALIDATION");
  });

  it("keeps the owner's own share when the owner opens their link", async () => {
    const owner = await createUser();
    const { documentId } = await createDocument(owner);
    const link = await createLink(documentId, "viewer", new Date(Date.now() + HOUR_MS));

    const response = await redeem(owner, { token: link.token });

    expect(response.status).toBe(HTTP_OK);
    const share = await shareOf(documentId, owner);
    expect(share?.role).toBe("owner");
    expect(share?.expires_at).toBeNull();
  });

  it("stops the redeemed share working once its expiry has passed", async () => {
    const owner = await createUser();
    const guest = await createUser();
    const { documentId } = await createDocument(owner);
    const link = await createLink(documentId, "viewer", new Date(Date.now() + HOUR_MS));
    await redeem(guest, { token: link.token });
    await pool.query(
      "UPDATE shares SET expires_at = NOW() - INTERVAL '1 second' WHERE document_id = $1 AND user_id = $2",
      [documentId, guest],
    );

    const response = await request(app)
      .get(`/api/v1/documents/${documentId}`)
      .set("Authorization", bearer(guest));

    expect(response.status).toBe(HTTP_NOT_FOUND);
  });

  it("never grants owner, even from a link row that says owner", async () => {
    const owner = await createUser();
    const guest = await createUser();
    const { documentId } = await createDocument(owner);
    const link = await createLink(documentId, "owner", new Date(Date.now() + HOUR_MS));

    const response = await redeem(guest, { token: link.token });

    expect(response.status).toBe(HTTP_NOT_FOUND);
    expect(await shareOf(documentId, guest)).toBeNull();
  });

  it("answers 400 for a body with an extra key", async () => {
    const guest = await createUser();

    const response = await redeem(guest, { token: "abc", role: "owner" });

    expect(response.status).toBe(HTTP_BAD_REQUEST);
    expect(response.body.code).toBe("VALIDATION");
  });
});
