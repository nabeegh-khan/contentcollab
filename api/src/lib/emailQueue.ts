import { Queue } from "bullmq";

export type EmailJobData =
  | { kind: "share"; to: string; documentId: string; shareId: string }
  | {
      kind: "mention";
      to: string;
      documentId: string;
      versionId: string;
      commentId: string;
      recipientUserId: string;
    };

const QUEUE_NAME = "contentcollab"; // Must match worker/src/queue.ts.
let queue: Queue<EmailJobData> | undefined;

function emailQueue(): Queue<EmailJobData> {
  queue ??= new Queue<EmailJobData>(QUEUE_NAME, {
    connection: {
      host: process.env.REDIS_HOST ?? "localhost",
      port: Number(process.env.REDIS_PORT ?? 6379),
      lazyConnect: true,
      enableOfflineQueue: false,
      connectTimeout: 1000,
      maxRetriesPerRequest: 1,
      commandTimeout: 2000,
    },
  });
  // Without a listener a Redis error is an uncaught exception in the API process
  queue.on("error", (error) => console.error("Email queue error", error));
  return queue;
}

export async function enqueueEmail(data: EmailJobData): Promise<void> {
  const jobId =
    data.kind === "share"
      ? `email-share-${data.shareId}`
      : `email-mention-${data.commentId}-${data.recipientUserId}`;

  await emailQueue().add("send-email", data, {
    jobId,
    attempts: 3,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 1000 },
  });
}

// Closes the queue's Redis connection. Tests call it (jest.teardown.ts) so Jest
// can exit; a later enqueueEmail opens a new queue.
export async function closeEmailQueue(): Promise<void> {
  const open = queue;
  queue = undefined;
  await open?.close();
}
