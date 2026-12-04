import { Queue } from "bullmq";
import { connection } from "./redis.js";

// One queue for every job type; the job name says which handler runs.
// Nothing adds jobs today: the API has no producer (ARCHITECTURE D33, D39), because the version
// comparison runs inside the API request, or in the DigitalOcean Function, and not through this
// queue. The worker idles on it. The API only reads the queue's length, for the Operations page
// (api/src/lib/status.ts). A new job type needs a producer in the API and a handler in worker.ts.
export const QUEUE_NAME = "contentcollab";

export const queue = new Queue(QUEUE_NAME, { connection });
