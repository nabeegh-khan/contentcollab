import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from "@jest/globals";
import jwt from "jsonwebtoken";
import request from "supertest";
import { requireDatabase } from "../lib/dbReady.js";
import { requireServices } from "../lib/reachable.js";
import type { EmailJobData } from "../lib/emailQueue.js";

// ESM: install the mock before importing server.ts, which imports both routes.
const enqueueEmail = jest.fn<(_data: EmailJobData) => Promise<void>>().mockResolvedValue(undefined);
jest.unstable_mockModule("../lib/emailQueue.js", () => ({ enqueueEmail }));
const { default: app } = await import("../server.js");
const { pool } = await import("../lib/db.js");

const secret = "email-notifications-route-test-secret";
const previousSecret = process.env.JWT_SECRET;
const userIds: string[] = [];
const documentIds: string[] = [];

async function user(displayName = "Email Test User") {
  const email = `email-${randomUUID()}@example.com`;
  const result = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, display_name)
     VALUES ($1, 'test-only-hash', $2) RETURNING id`,
    [email, displayName],
  );
  const id = result.rows[0]!.id;
  userIds.push(id);
  return { id, email };
}

async function document(ownerId: string) {
  const result = await pool.query<{ id: string }>(
    "INSERT INTO documents (title, owner_id) VALUES ('Email Test Document', $1) RETURNING id",
    [ownerId],
  );
  const id = result.rows[0]!.id;
  documentIds.push(id);
  await pool.query("INSERT INTO shares (document_id, user_id, role) VALUES ($1, $2, 'owner')", [
    id,
    ownerId,
  ]);
  return id;
}

async function version(documentId: string, uploaderId: string) {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO document_versions
       (document_id, number, filename, content_type, size, checksum, object_key, uploaded_by)
     VALUES ($1, 1, 'test.txt', 'text/plain', 0, $2, $3, $4) RETURNING id`,
    [documentId, randomUUID(), `test/${randomUUID()}`, uploaderId],
  );
  return result.rows[0]!.id;
}

function bearer(id: string) {
  return `Bearer ${jwt.sign({}, secret, { subject: id, expiresIn: "24h" })}`;
}

beforeAll(async () => {
  process.env.JWT_SECRET = secret;
  await requireServices(
    [
      {
        name: "PostgreSQL",
        host: process.env.DB_HOST ?? "localhost",
        port: Number(process.env.DB_PORT ?? 5432),
      },
    ],
    1000,
  );
  await requireDatabase(pool, 1000);
});

afterEach(() => {
  enqueueEmail.mockClear();
});

afterAll(async () => {
  try {
    if (documentIds.length) {
      await pool.query("DELETE FROM documents WHERE id = ANY($1::uuid[])", [documentIds]);
    }
    if (userIds.length) {
      await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [userIds]);
    }
  } finally {
    await pool.end();
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

describe("email notification jobs", () => {
  it("queues exactly one email after a new email share", async () => {
    const owner = await user();
    const invitee = await user();
    const documentId = await document(owner.id);
    const res = await request(app)
      .post(`/api/v1/documents/${documentId}/shares`)
      .set("Authorization", bearer(owner.id))
      .send({ email: invitee.email, role: "viewer" });

    expect(res.status).toBe(201);
    expect(enqueueEmail).toHaveBeenCalledTimes(1);
    expect(enqueueEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "share",
        to: invitee.email,
        documentId,
        shareId: res.body.id,
      }),
    );
  });

  it("does not queue for a duplicate email share", async () => {
    const owner = await user();
    const invitee = await user();
    const documentId = await document(owner.id);
    await pool.query("INSERT INTO shares (document_id, user_id, role) VALUES ($1, $2, 'viewer')", [
      documentId,
      invitee.id,
    ]);
    const res = await request(app)
      .post(`/api/v1/documents/${documentId}/shares`)
      .set("Authorization", bearer(owner.id))
      .send({ email: invitee.email, role: "viewer" });

    expect(res.status).toBe(409);
    expect(enqueueEmail).not.toHaveBeenCalled();
  });

  it("does not queue when the recipient does not exist", async () => {
    const owner = await user();
    const documentId = await document(owner.id);
    const res = await request(app)
      .post(`/api/v1/documents/${documentId}/shares`)
      .set("Authorization", bearer(owner.id))
      .send({ email: `missing-${randomUUID()}@example.com`, role: "viewer" });

    expect(res.status).toBe(404);
    expect(enqueueEmail).not.toHaveBeenCalled();
  });

  it("does not queue an email for a link share", async () => {
    const owner = await user();
    const documentId = await document(owner.id);
    const res = await request(app)
      .post(`/api/v1/documents/${documentId}/shares`)
      .set("Authorization", bearer(owner.id))
      .send({ link: true, role: "viewer" });

    expect(res.status).toBe(201);
    expect(enqueueEmail).not.toHaveBeenCalled();
  });

  it("queues one email for each valid mentioned user", async () => {
    const owner = await user("EmailOwner");
    const first = await user("MentionFirst");
    const second = await user("MentionSecond");
    await user("UnsharedMention");
    const documentId = await document(owner.id);
    const versionId = await version(documentId, owner.id);
    for (const recipient of [first, second]) {
      await pool.query(
        "INSERT INTO shares (document_id, user_id, role) VALUES ($1, $2, 'commenter')",
        [documentId, recipient.id],
      );
    }

    const res = await request(app)
      .post(`/api/v1/documents/${documentId}/versions/${versionId}/comments`)
      .set("Authorization", bearer(owner.id))
      .send({ body: "Hello @MentionFirst @MentionSecond @UnsharedMention" });

    expect(res.status).toBe(201);
    expect(enqueueEmail).toHaveBeenCalledTimes(2);
    expect(enqueueEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "mention",
        to: first.email,
        documentId,
        commentId: res.body.id,
        recipientUserId: first.id,
      }),
    );
    expect(enqueueEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "mention",
        to: second.email,
        documentId,
        commentId: res.body.id,
        recipientUserId: second.id,
      }),
    );
  });

  it("still answers 201 for a share when the queue is down", async () => {
    enqueueEmail.mockRejectedValueOnce(new Error("redis down"));
    const owner = await user();
    const invitee = await user();
    const documentId = await document(owner.id);
    const res = await request(app)
      .post(`/api/v1/documents/${documentId}/shares`)
      .set("Authorization", bearer(owner.id))
      .send({ email: invitee.email, role: "viewer" });

    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
  });

  it("still answers 201 for a comment when the queue is down, and links the version", async () => {
    enqueueEmail.mockRejectedValueOnce(new Error("redis down"));
    const owner = await user();
    const recipient = await user("MentionQueueDown");
    const documentId = await document(owner.id);
    const versionId = await version(documentId, owner.id);
    await pool.query(
      "INSERT INTO shares (document_id, user_id, role) VALUES ($1, $2, 'commenter')",
      [documentId, recipient.id],
    );
    const res = await request(app)
      .post(`/api/v1/documents/${documentId}/versions/${versionId}/comments`)
      .set("Authorization", bearer(owner.id))
      .send({ body: "Hello @MentionQueueDown" });

    expect(res.status).toBe(201);
    expect(enqueueEmail).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "mention", versionId }),
    );
  });

  it("does not queue when a comment transaction fails", async () => {
    const owner = await user();
    const recipient = await user("MentionOnFailure");
    const documentId = await document(owner.id);
    const versionId = await version(documentId, owner.id);
    await pool.query(
      "INSERT INTO shares (document_id, user_id, role) VALUES ($1, $2, 'commenter')",
      [documentId, recipient.id],
    );

    // The parent belongs to another version; the handler rejects inside BEGIN/ROLLBACK.
    const otherVersion = await pool.query<{ id: string }>(
      `INSERT INTO document_versions
         (document_id, number, filename, content_type, size, checksum, object_key, uploaded_by)
       VALUES ($1, 2, 'other.txt', 'text/plain', 0, $2, $3, $4) RETURNING id`,
      [documentId, randomUUID(), `test/${randomUUID()}`, owner.id],
    );
    const parent = await pool.query<{ id: string }>(
      "INSERT INTO comments (version_id, author_id, body) VALUES ($1, $2, 'Parent') RETURNING id",
      [otherVersion.rows[0]!.id, owner.id],
    );
    const res = await request(app)
      .post(`/api/v1/documents/${documentId}/versions/${versionId}/comments`)
      .set("Authorization", bearer(owner.id))
      .send({ body: "Hello @MentionOnFailure", parentId: parent.rows[0]!.id });

    expect(res.status).toBe(400);
    expect(enqueueEmail).not.toHaveBeenCalled();
  });
});
