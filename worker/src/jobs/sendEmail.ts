import type { Job } from "bullmq";
import { UnrecoverableError } from "bullmq";

export type EmailJobData =
  | { kind: "share"; to: string; documentId: string; shareId: string; versionId?: string }
  | {
      kind: "mention";
      to: string;
      documentId: string;
      commentId: string;
      recipientUserId: string;
      versionId?: string;
    };

type Fetcher = typeof fetch;
type EmailConfig = {
  apiKey: string;
  senderEmail: string;
  senderName: string;
  publicHost: string;
};

// The web app routes on the hash (web/src/route.js): one version of a document is
// #/documents/<id>/versions/<id>; any other address opens the documents page.
function documentUrl(publicHost: string, documentId: string, versionId?: string): string {
  const base = `https://${publicHost}/`;
  if (!versionId) return base;
  return `${base}#/documents/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(versionId)}`;
}

export function sendEmailWith(fetcher: Fetcher, config: EmailConfig) {
  return async (job: Job<EmailJobData>): Promise<void> => {
    const data = job.data;
    if (!job.id || !data?.to || !data.documentId) {
      throw new UnrecoverableError("Invalid email job");
    }

    const link = documentUrl(config.publicHost, data.documentId, data.versionId);
    let subject: string;
    let body: string;

    if (data.kind === "share" && data.shareId) {
      subject = "A document was shared with you";
      body = `A document was shared with you. Open it here: ${link}`;
    } else if (data.kind === "mention" && data.commentId && data.recipientUserId) {
      subject = "You were mentioned in a document";
      body = `You were mentioned in a comment. Open the document here: ${link}`;
    } else {
      throw new UnrecoverableError("Invalid email job kind");
    }

    const response = await fetcher("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": config.apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: {
          email: config.senderEmail,
          name: config.senderName,
        },
        to: [{ email: data.to }],
        subject,
        textContent: body,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (response.ok) return;
    if (
      response.status >= 400 &&
      response.status < 500 &&
      response.status !== 408 &&
      response.status !== 429
    ) {
      throw new UnrecoverableError(`Email provider rejected request: ${response.status}`);
    }
    throw new Error(`Email provider unavailable: ${response.status}`);
  };
}

// Null when any setting is missing: the cluster sets none of them until a provider key exists
export function emailConfigFromEnv(env: NodeJS.ProcessEnv): EmailConfig | null {
  const apiKey = env.BREVO_API_KEY;
  const senderEmail = env.BREVO_SENDER_EMAIL;
  const publicHost = env.PUBLIC_HOST;

  if (!apiKey || !senderEmail || !publicHost) return null;

  return {
    apiKey,
    senderEmail,
    senderName: env.BREVO_SENDER_NAME || "ContentCollab",
    publicHost,
  };
}

// Without settings a job is skipped, not failed, so an unconfigured cluster retries nothing
export function sendEmailFromEnv(env: NodeJS.ProcessEnv, fetcher: Fetcher) {
  const config = emailConfigFromEnv(env);
  if (!config) {
    return async (job: Job<EmailJobData>): Promise<void> => {
      console.log(
        `send-email ${job.id} skipped: BREVO_API_KEY, BREVO_SENDER_EMAIL or PUBLIC_HOST not set`,
      );
    };
  }
  return sendEmailWith(fetcher, config);
}
