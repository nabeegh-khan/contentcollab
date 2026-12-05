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
  senderEmail: "test@example.com",
  senderName: "ContentCollab",
  publicHost: "contentcollab.app",
};

function job(id: string, data: EmailJobData): Job<EmailJobData> {
  return { id, data } as Job<EmailJobData>;
}

type BrevoRequestBody = {
  sender: {
    email: string;
    name: string;
  };
  to: Array<{ email: string }>;
  subject: string;
  textContent: string;
};

test("share email sends a Brevo request with the document link", async () => {
  const requests: Array<{ url: string; init: RequestInit }> = [];

  const fetcher = (async (
    url: string | URL | Request,
    init?: RequestInit,
  ) => {
    requests.push({ url: String(url), init: init ?? {} });
    return new Response(
      JSON.stringify({ messageId: "message-1" }),
      { status: 201 },
    );
  }) as typeof fetch;

  await sendEmailWith(fetcher, config)(
    job("email-share-share-1", {
      kind: "share",
      to: "recipient@example.com",
      documentId: "doc-1",
      shareId: "share-1",
      versionId: "ver-1",
    }),
  );

  assert.equal(requests.length, 1);

  const request = requests[0];
  assert.ok(request);
  assert.equal(request.url, "https://api.brevo.com/v3/smtp/email");
  assert.equal(request.init.method, "POST");

  const headers = request.init.headers as Record<string, string>;
  assert.equal(headers["api-key"], "test-key");
  assert.equal(headers["Content-Type"], "application/json");
  assert.equal(headers.Accept, "application/json");

  const body = JSON.parse(
    String(request.init.body),
  ) as BrevoRequestBody;

  assert.deepEqual(body.sender, {
    email: "test@example.com",
    name: "ContentCollab",
  });
  assert.deepEqual(body.to, [
    { email: "recipient@example.com" },
  ]);
  assert.match(body.subject, /shared/i);
  assert.match(
    body.textContent,
    /https:\/\/contentcollab\.app\/#\/documents\/doc-1\/versions\/ver-1/,
  );
});

test("mention email sends the recipient and document link", async () => {
  let requestBody: BrevoRequestBody | undefined;

  const fetcher = (async (
    _url: string | URL | Request,
    init?: RequestInit,
  ) => {
    requestBody = JSON.parse(
      String(init?.body),
    ) as BrevoRequestBody;
    return new Response(
      JSON.stringify({ messageId: "message-2" }),
      { status: 201 },
    );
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

  assert.ok(requestBody);
  assert.deepEqual(requestBody.to, [
    { email: "mentioned@example.com" },
  ]);
  assert.match(requestBody.subject, /mentioned/i);
  assert.match(
    requestBody.textContent,
    /https:\/\/contentcollab\.app\/$/,
  );
});

test("an invalid email job does not call Brevo", async () => {
  let calls = 0;

  const fetcher = (async () => {
    calls += 1;
    return new Response(null, { status: 201 });
  }) as typeof fetch;

  await assert.rejects(
    sendEmailWith(fetcher, config)(
      job("email-invalid", {
        kind: "share",
        to: "",
        documentId: "doc-1",
        shareId: "share-1",
      }),
    ),
    { name: "UnrecoverableError" },
  );

  assert.equal(calls, 0);
});

test("transient Brevo failure rejects so BullMQ can retry", async () => {
  const fetcher = (async () =>
    new Response(null, { status: 503 })) as typeof fetch;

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

test("email configuration requires the key, sender email and public host", () => {
  assert.equal(emailConfigFromEnv({}), null);

  assert.equal(
    emailConfigFromEnv({
      BREVO_API_KEY: "test-key",
      BREVO_SENDER_EMAIL: "test@example.com",
    }),
    null,
  );

  assert.deepEqual(
    emailConfigFromEnv({
      BREVO_API_KEY: "test-key",
      BREVO_SENDER_EMAIL: "test@example.com",
      PUBLIC_HOST: "contentcollab.app",
    }),
    {
      apiKey: "test-key",
      senderEmail: "test@example.com",
      senderName: "ContentCollab",
      publicHost: "contentcollab.app",
    },
  );

  assert.deepEqual(
    emailConfigFromEnv({
      BREVO_API_KEY: "test-key",
      BREVO_SENDER_EMAIL: "test@example.com",
      BREVO_SENDER_NAME: "Project Team",
      PUBLIC_HOST: "contentcollab.app",
    }),
    {
      apiKey: "test-key",
      senderEmail: "test@example.com",
      senderName: "Project Team",
      publicHost: "contentcollab.app",
    },
  );
});

test("a job is skipped when email configuration is missing", async () => {
  let calls = 0;

  const fetcher = (async () => {
    calls += 1;
    return new Response(null, { status: 201 });
  }) as typeof fetch;

  await sendEmailFromEnv({}, fetcher)(
    job("email-share-share-3", {
      kind: "share",
      to: "recipient@example.com",
      documentId: "doc-3",
      shareId: "share-3",
    }),
  );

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
  test(`Brevo status ${status} is ${
    retryable ? "retryable" : "not retryable"
  }`, async () => {
    const fetcher = (async () =>
      new Response(null, { status })) as typeof fetch;

    const result = sendEmailWith(fetcher, config)(
      job(`email-share-status-${status}`, {
        kind: "share",
        to: "recipient@example.com",
        documentId: "doc-4",
        shareId: "share-4",
      }),
    );

    await assert.rejects(result, (error: Error) => {
      return (error.name === "UnrecoverableError") === !retryable;
    });
  });
}