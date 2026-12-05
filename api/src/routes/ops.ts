import { Router } from "express";
import { z } from "zod";
import { DrillRateLimited, type DrillTarget } from "../lib/ops/drill.js";
import { validate } from "../lib/validate.js";
import { log } from "../lib/log.js";
import { cachedFor } from "../lib/replicas.js";
import {
  buildSnapshot,
  CACHE_SECONDS,
  SOURCE_TIMEOUT_MS,
  type OpsSources,
} from "../lib/ops/snapshot.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireOpsAdmin } from "../middleware/requireOpsAdmin.js";

export type { OpsSources };

const MS_PER_SECOND = 1000;
// The session count asks every replica, so concurrent operator tabs share one ask; short, so the card is live
const SESSIONS_CACHE_MS = 2000;

export interface OpsOptions {
  env?: Record<string, string | undefined>;
  ttlMs?: number;
  now?: () => number;
  grafanaUrl: string | null;
  timeoutMs?: number;
  /** The restart drill (D31); without it the route is not there (not in a cluster). */
  drill?: (target: DrillTarget, actorUserId: string) => Promise<object>;
  /** Per-pod CPU and memory for the charts; without it the route is not there (no Prometheus). */
  series?: () => Promise<object>;
  /** Open WebSocket sessions over all replicas (D38); without it the route is not there. */
  sessions?: () => Promise<object>;
}

// GET /api/v1/ops (D31): cluster internals for the operations panel. Sign-in and the admin check sit on
// the whole router, so every route added here has both; the snapshot is built at most once per window.
export function opsRoutes(sources: OpsSources, options: OpsOptions): Router {
  const router = Router();
  router.use(requireAuth, requireOpsAdmin(options.env));
  const snapshot = cachedFor(
    options.ttlMs ?? CACHE_SECONDS * MS_PER_SECOND,
    () =>
      buildSnapshot(sources, {
        grafanaUrl: options.grafanaUrl,
        timeoutMs: options.timeoutMs ?? SOURCE_TIMEOUT_MS,
      }),
    options.now,
  );
  // GET /ops/access (D50): the router's checks already ran, so reaching here means an operator. The web
  // client asks once after sign-in to decide whether to show the Operations link; no source is read.
  router.get("/access", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ operator: true });
  });
  router.get("/", async (_req, res) => {
    res.set("Cache-Control", "no-store").json(await snapshot());
  });
  const { series } = options;
  if (series) {
    const cached = cachedFor(
      options.ttlMs ?? CACHE_SECONDS * MS_PER_SECOND,
      async () => {
        try {
          return { series: await series() };
        } catch (error) {
          // The reason for the log, not for the client: it can hold hosts and driver text
          log("warn", "ops: the series could not be read", {
            component: "ops",
            error: error instanceof Error ? error.message : String(error),
          });
          return { series: null, error: "unavailable" };
        }
      },
      options.now,
    );
    router.get("/series", async (_req, res) => {
      res.set("Cache-Control", "no-store").json(await cached());
    });
  }
  const { sessions } = options;
  if (sessions) {
    const counted = cachedFor(
      options.ttlMs ?? SESSIONS_CACHE_MS,
      async () => {
        try {
          return { sessions: await sessions() };
        } catch (error) {
          // The reason for the log, not for the client: it can hold hosts and driver text
          log("warn", "ops: the sessions could not be counted", {
            component: "ops",
            error: error instanceof Error ? error.message : String(error),
          });
          return { sessions: null, error: "unavailable" };
        }
      },
      options.now,
    );
    router.get("/sessions", async (_req, res) => {
      res.set("Cache-Control", "no-store").json(await counted());
    });
  }
  const { drill } = options;
  if (drill) {
    // Only the two targets: the code picks the pod, so a client can never name one
    const body = z.strictObject({ target: z.enum(["api", "postgres"]) });
    router.post("/drills", validate(body), async (req, res) => {
      try {
        const done = await drill(req.body.target, res.locals.userId as string);
        res.set("Cache-Control", "no-store").json(done);
      } catch (error) {
        if (error instanceof DrillRateLimited) {
          res.set("Retry-After", String(error.retryAfterSeconds));
        }
        throw error;
      }
    });
  }
  return router;
}
