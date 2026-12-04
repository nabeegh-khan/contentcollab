import type { Job } from "bullmq";
import { UnrecoverableError } from "bullmq";

export type EmailJobData =
  | { kind: "share"; to: string; documentId: string; shareId: string }
  | {
      kind: "mention";
      to: string;
      documentId: string;
      commentId: string;
      recipientUserId: string;
    };

type Fetcher = typeof fetch;
type EmailConfig = { apiKey: string; from: string; publicHost: string };

function documentUrl(publicHost: string, documentId: string): string {
  // Confirm this path with the frontend before deploying the email feature.
  const base = new URL(`https://${publicHost}`);
  return new URL(`/documents/${encodeURIComponent(documentId)}`, base).toString();
}

export function sendEmailWith(fetcher: Fetcher, config: EmailConfig) {
  return async (job: Job<EmailJobData>): Promise<void> => {
    const data = job.data;
    if (!job.id || !data?.to || !data.documentId) {
      throw new UnrecoverableError("Invalid email job");
    }

    const link = documentUrl(config.publicHost, data.documentId);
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

    const response = await fetcher("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": job.id,
      },
      body: JSON.stringify({ from: config.from, to: [data.to], subject, text: body }),
      signal: AbortSignal.timeout(10_000),
    });

    if (response.ok) return;
    if (response.status >= 400 && response.status < 500 && response.status !== 429) {
      throw new UnrecoverableError(`Email provider rejected request: ${response.status}`);
    }
    throw new Error(`Email provider unavailable: ${response.status}`);
  };
}

export function emailConfigFromEnv(env: NodeJS.ProcessEnv): EmailConfig {
  const apiKey = env.RESEND_API_KEY;
  const from = env.EMAIL_FROM;
  const publicHost = env.PUBLIC_HOST;
  if (!apiKey || !from || !publicHost) {
    throw new Error("RESEND_API_KEY, EMAIL_FROM and PUBLIC_HOST are required");
  }
  return { apiKey, from, publicHost };
}
