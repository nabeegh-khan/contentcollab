import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@jest/globals";

// The BullMQ queue holds a Redis connection (or, with Redis down, a reconnect
// timer) that keeps Node alive. If nothing closes it, Jest never exits: the
// CI test job hung on main after #217. This runs the real module in a child
// process, the way Jest's worker holds it, and requires that process to exit
// on its own once closeEmailQueue() has run. Redis is whatever REDIS_HOST and
// REDIS_PORT name: live in CI, usually absent locally; both must exit.
const apiRoot = fileURLToPath(new URL("../../", import.meta.url));
const EXIT_WITHIN_MS = 10_000;
const TEST_TIMEOUT_MS = 2 * EXIT_WITHIN_MS;

const script = `
const { enqueueEmail, closeEmailQueue } = await import("./src/lib/emailQueue.ts");
try {
  await enqueueEmail({ kind: "share", to: "a@example.com", documentId: "d", shareId: "close-test" });
} catch {
  // Redis down: the add is rejected; the connection must still be closed below
}
await closeEmailQueue();
await closeEmailQueue(); // a second close is a no-op
`;

function runChild(): Promise<{ code: number | null; timedOut: boolean; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "--input-type=module", "--eval", script],
      { cwd: apiRoot, env: process.env, stdio: ["ignore", "ignore", "pipe"] },
    );
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve({ code: null, timedOut: true, stderr });
    }, EXIT_WITHIN_MS);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, timedOut: false, stderr });
    });
  });
}

describe("closeEmailQueue", () => {
  it(
    "closes the queue so a process that enqueued an email exits on its own",
    async () => {
      const result = await runChild();
      // toMatchObject prints the whole result, stderr included, when it fails
      expect(result).toMatchObject({ timedOut: false, code: 0 });
    },
    TEST_TIMEOUT_MS,
  );
});
