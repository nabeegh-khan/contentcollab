import { afterAll } from "@jest/globals";
import { closeEmailQueue } from "./lib/emailQueue.js";

// Every test file that reaches the share or comment routes opens the BullMQ
// email queue; an open Redis connection keeps Jest from exiting (CI hung after
// #217). Closing it here covers every test file, present and future.
afterAll(closeEmailQueue);
