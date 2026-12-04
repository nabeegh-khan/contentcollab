import assert from "node:assert/strict";
import { test } from "node:test";
import type { Job } from "bullmq";
import { sendEmailWith, type EmailJobData } from "./sendEmail.js";

const config = {
  apiKey: "test-key",
  from: "ContentCollab <test@example.com>",
  publicHost: "contentcollab.app",
};

function job(id: string, data: EmailJobData): Job<EmailJobData> {
  return { id, data } as Job<EmailJobData>;
}

test("share email contains the document link and a stable idempotency key", async () => {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify({ id: "email-1" }), { status: 200 });
  }) as typeof fetch;

  await sendEmailWith(fetcher, config)(
    job("email-share-share-1", {
      kind: "share",
      to: "recipient@example.com",
      documentId: "doc-1",
      shareId: "share-1",
    }),
  );

  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.url, "https://api.resend.com/emails");
  assert.equal((requests[0]?.init.headers as Record<string, string>)["Idempotency-Key"], "email-share-share-1");
  const body = JSON.parse(String(requests[0]?.init.body)) as {
    to: string[];
    subject: string;
    text: string;
  };
  assert.deepEqual(body.to, ["recipient@example.com"]);
  assert.match(body.subject, /shared/);
  assert.match(body.text, /https:\/\/contentcollab\.app\/documents\/doc-1/);
});

test("mention email contains the document link", async () => {
  let body = "";
  const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
    body = String(init?.body);
    return new Response(null, { status: 200 });
  }) as typeof fetch;

  await sendEmailWith(fetcher, config)(
    job("email-mention-comment-1-user-1", {
      kind: "mention",
      to: "mentioned@example.com",
      documentId: "doc-1",
      commentId: "comment-1",
      recipientUserId: "user-1",
    }),
  );

  assert.match(body, /mentioned@example\.com/);
  assert.match(body, /contentcollab\.app\/documents\/doc-1/);
});

test("transient provider failures reject so BullMQ can retry", async () => {
  const fetcher = (async () => new Response(null, { status: 503 })) as typeof fetch;
  await assert.rejects(
    sendEmailWith(fetcher, config)(
      job("email-share-share-2", {
        kind: "share",
        to: "recipient@example.com",
        documentId: "doc-2",
        shareId: "share-2",
      }),
    ),
    /503/,
  );
});
