import assert from "node:assert/strict";
import { test } from "node:test";
import type { Job } from "bullmq";
import {
  emailConfigFromEnv,
  sendEmailFromEnv,
  sendEmailWith,
  type EmailJobData,
} from "./sendEmail.js";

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

  await sendEmailWith(
    fetcher,
    config,
  )(
    job("email-share-share-1", {
      kind: "share",
      to: "recipient@example.com",
      documentId: "doc-1",
      shareId: "share-1",
      versionId: "ver-1",
    }),
  );

  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.url, "https://api.resend.com/emails");
  assert.equal(
    (requests[0]?.init.headers as Record<string, string>)["Idempotency-Key"],
    "email-share-share-1",
  );
  const body = JSON.parse(String(requests[0]?.init.body)) as {
    to: string[];
    subject: string;
    text: string;
  };
  assert.deepEqual(body.to, ["recipient@example.com"]);
  assert.match(body.subject, /shared/);
  assert.match(body.text, /https:\/\/contentcollab\.app\/#\/documents\/doc-1\/versions\/ver-1/);
});

test("mention email contains the document link", async () => {
  let body = "";
  const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
    body = String(init?.body);
    return new Response(null, { status: 200 });
  }) as typeof fetch;

  await sendEmailWith(
    fetcher,
    config,
  )(
    job("email-mention-comment-1-user-1", {
      kind: "mention",
      to: "mentioned@example.com",
      documentId: "doc-1",
      commentId: "comment-1",
      recipientUserId: "user-1",
    }),
  );

  assert.match(body, /mentioned@example\.com/);
  assert.match(body, /here: https:\/\/contentcollab\.app\/"/);
});

test("transient provider failures reject so BullMQ can retry", async () => {
  const fetcher = (async () => new Response(null, { status: 503 })) as typeof fetch;
  await assert.rejects(
    sendEmailWith(
      fetcher,
      config,
    )(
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

test("a mention without a version links to the documents page, which the web app routes", async () => {
  let text = "";
  const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
    text = (JSON.parse(String(init?.body)) as { text: string }).text;
    return new Response(null, { status: 200 });
  }) as typeof fetch;
  await sendEmailWith(
    fetcher,
    config,
  )(
    job("email-mention-c-u", {
      kind: "mention",
      to: "m@example.com",
      documentId: "doc-1",
      commentId: "c",
      recipientUserId: "u",
    }),
  );
  assert.match(text, /https:\/\/contentcollab\.app\/$/);
});

test("the email settings are null unless all three variables are set", () => {
  assert.equal(emailConfigFromEnv({}), null);
  assert.equal(emailConfigFromEnv({ RESEND_API_KEY: "k", EMAIL_FROM: "a@b.c" }), null);
  assert.deepEqual(
    emailConfigFromEnv({ RESEND_API_KEY: "k", EMAIL_FROM: "a@b.c", PUBLIC_HOST: "h.app" }),
    { apiKey: "k", from: "a@b.c", publicHost: "h.app" },
  );
});

test("without email settings a job is skipped: it succeeds and calls no provider", async () => {
  let calls = 0;
  const fetcher = (async () => {
    calls += 1;
    return new Response(null, { status: 200 });
  }) as typeof fetch;
  await sendEmailFromEnv(
    {},
    fetcher,
  )(job("email-share-s", { kind: "share", to: "r@example.com", documentId: "d", shareId: "s" }));
  assert.equal(calls, 0);
});

for (const [status, retryable] of [
  [400, false],
  [401, false],
  [422, false],
  [408, true],
  [429, true],
  [500, true],
] as const) {
  test(`provider status ${status} is ${retryable ? "retried" : "not retried"}`, async () => {
    const fetcher = (async () => new Response(null, { status })) as typeof fetch;
    const run = sendEmailWith(
      fetcher,
      config,
    )(
      job("email-share-s9", { kind: "share", to: "r@example.com", documentId: "d", shareId: "s9" }),
    );
    await assert.rejects(
      run,
      (error: Error) => (error.name === "UnrecoverableError") === !retryable,
    );
  });
}
