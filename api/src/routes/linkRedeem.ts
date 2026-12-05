// POST /links/redeem (ARCHITECTURE D46): turns an unexpired share link into the caller's own share, so
// every route's role check (requireRole) lets them in until the link's expiry. The token comes in the
// body, never the path, so no access log holds it.
import { Router } from "express";
import { z } from "zod";
import { pool } from "../lib/db.js";
import { HttpError } from "../lib/httpError.js";
import { HTTP_NOT_FOUND, HTTP_OK } from "../lib/httpStatus.js";
import { validate } from "../lib/validate.js";
import { requireAuth } from "../middleware/requireAuth.js";

// The share route makes 43-character base64url tokens; the cap only bounds what a client can send
const MAX_TOKEN_LENGTH = 256;
const redeemSchema = z.strictObject({ token: z.string().min(1).max(MAX_TOKEN_LENGTH) });

type RedeemRow = { document_id: string; current_version_id: string | null };

// One statement: find the live link (never an owner one, whatever a row says), give the caller its
// role and expiry, remember which link it came from (revoking the link cascades). A caller with a live share keeps it as it is; an expired share of
// theirs is replaced. ON CONFLICT DO UPDATE is atomic under concurrency (PostgreSQL 18, INSERT).
const REDEEM_SQL = `
  WITH link AS (
    SELECT id, document_id, role, expires_at
    FROM shares
    WHERE link_token = $1
      AND (expires_at IS NULL OR expires_at > NOW())
      AND role <> 'owner'
  ),
  granted AS (
    INSERT INTO shares (document_id, user_id, role, expires_at, granted_by_link_id)
    SELECT document_id, $2, role, expires_at, id FROM link
    ON CONFLICT (document_id, user_id) DO UPDATE
      SET role = EXCLUDED.role,
          expires_at = EXCLUDED.expires_at,
          granted_by_link_id = EXCLUDED.granted_by_link_id
      WHERE shares.expires_at IS NOT NULL AND shares.expires_at <= NOW()
    RETURNING id
  )
  SELECT d.id AS document_id, d.current_version_id
  FROM link
  JOIN documents d ON d.id = link.document_id`;

const router = Router();

router.post("/redeem", requireAuth, validate(redeemSchema), async (req, res) => {
  const { token } = req.body as z.infer<typeof redeemSchema>;
  const result = await pool.query<RedeemRow>(REDEEM_SQL, [token, res.locals.userId]);
  const row = result.rows[0];
  if (!row) {
    throw new HttpError(HTTP_NOT_FOUND, "NOT_FOUND", "Link Not Found");
  }
  res.status(HTTP_OK).json({ documentId: row.document_id, versionId: row.current_version_id });
});

export default router;
