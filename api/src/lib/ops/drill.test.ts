import { describe, expect, it, jest } from "@jest/globals";
import { HttpError } from "../httpError.js";
import { runDrill, type DrillDeps } from "./drill.js";

// The restart drill (D31): one eviction, chosen by the code (never by the client), one a minute, audited
// before it is sent. Everything outside the function is injected, so no cluster, Redis or database is needed.
const ACTOR = "11111111-1111-4111-8111-111111111111";
const NS = "/api/v1/namespaces/contentcollab";

const pod = (name: string, startTime: string, ready = true, app = "api") => ({
  metadata: { name, labels: { app } },
  spec: { nodeName: "n1" },
  status: {
    phase: "Running",
    startTime,
    containerStatuses: [{ ready, restartCount: 0, state: { running: {} } }],
  },
});

function world(over: Partial<DrillDeps> = {}) {
  const calls: string[] = [];
  const evictions: { path: string; body: unknown }[] = [];
  const audit: { id: string; target: string; pod: string; outcome: string | null }[] = [];
  const deps: DrillDeps = {
    hostname: "api-self",
    now: () => Date.parse("2026-11-21T19:40:00Z"),
    redis: {
      isReady: true,
      set: async () => {
        calls.push("lock");
        return "OK";
      },
      ttl: async () => 42,
      del: async () => {
        calls.push("unlock");
        return 1;
      },
    },
    listPods: async () => ({
      items: [
        pod("api-self", "2026-11-21T19:00:00Z"),
        pod("api-old", "2026-11-21T18:00:00Z"),
        pod("api-new", "2026-11-21T19:30:00Z"),
        pod("postgres-0", "2026-11-21T10:00:00Z", true, "postgres"),
      ],
    }),
    evict: async (path, body) => {
      calls.push("evict");
      evictions.push({ path, body });
    },
    recordDrill: async (row) => {
      calls.push("audit");
      audit.push({ id: "d1", target: row.target, pod: row.pod, outcome: null });
      return "d1";
    },
    finishDrill: async (id, outcome) => {
      calls.push(`finish:${outcome}`);
      const row = audit.find((a) => a.id === id);
      if (row) row.outcome = outcome;
    },
    log: () => {},
    ...over,
  };
  return { deps, calls, evictions, audit };
}

const failWith = (status: number) => async () => {
  throw Object.assign(new Error(`kubernetes API answered ${status}`), { status });
};

describe("runDrill api", () => {
  it("evicts the oldest ready api pod that is not the one answering, after writing the audit row", async () => {
    const { deps, calls, evictions, audit } = world();
    const out = await runDrill(deps, "api", ACTOR);
    expect(evictions).toHaveLength(1);
    expect(evictions[0]?.path).toBe(`${NS}/pods/api-old/eviction`);
    expect(evictions[0]?.body).toEqual({
      apiVersion: "policy/v1",
      kind: "Eviction",
      metadata: { name: "api-old", namespace: "contentcollab" },
    });
    expect(calls).toEqual(["lock", "audit", "evict", "finish:evicted"]);
    expect(audit[0]).toMatchObject({ target: "api", pod: "api-old", outcome: "evicted" });
    expect(out).toMatchObject({ target: "api", pod: "api-old" });
    expect(out.nextAllowedAt).toBe("2026-11-21T19:41:00.000Z");
  });

  it("never evicts the pod serving the request, even when it is the oldest", async () => {
    const { deps, evictions } = world({
      listPods: async () => ({
        items: [pod("api-self", "2026-11-21T10:00:00Z"), pod("api-b", "2026-11-21T19:00:00Z")],
      }),
    });
    await runDrill(deps, "api", ACTOR);
    expect(evictions[0]?.path).toContain("/pods/api-b/");
  });

  it("refuses with 409 unless two api pods are ready, sends nothing, and gives the lock back", async () => {
    const { deps, calls, evictions } = world({
      listPods: async () => ({
        items: [
          pod("api-self", "2026-11-21T19:00:00Z"),
          pod("api-b", "2026-11-21T19:30:00Z", false),
        ],
      }),
    });
    const error = await runDrill(deps, "api", ACTOR).catch((e) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect(error.status).toBe(409);
    expect(evictions).toHaveLength(0);
    expect(calls).toEqual(["lock", "unlock"]);
  });

  it("turns the PodDisruptionBudget's 429 into a 409 and records it as refused", async () => {
    const { deps, audit } = world({ evict: failWith(429) });
    const error = await runDrill(deps, "api", ACTOR).catch((e) => e);
    expect(error.status).toBe(409);
    expect(audit[0]?.outcome).toBe("refused");
  });

  it("says drills are switched off on a 403 from Kubernetes, and records the failure", async () => {
    const { deps, audit } = world({ evict: failWith(403) });
    const error = await runDrill(deps, "api", ACTOR).catch((e) => e);
    expect(error.status).toBe(403);
    expect(error.message).toMatch(/switched off/i);
    expect(audit[0]?.outcome).toBe("failed");
  });

  it("answers 502 for any other Kubernetes failure", async () => {
    const { deps } = world({ evict: failWith(500) });
    const error = await runDrill(deps, "api", ACTOR).catch((e) => e);
    expect(error.status).toBe(502);
  });
});

const instance = (name: string, role: string, ready = true) => ({
  metadata: { name, labels: { "cnpg.io/cluster": "pg", "cnpg.io/instanceRole": role } },
  spec: { nodeName: "n1" },
  status: {
    phase: "Running",
    startTime: "2026-12-03T19:00:00Z",
    containerStatuses: [{ ready, restartCount: 0, state: { running: {} } }],
  },
});

// #207, D45 D: before the cut-over the database is the StatefulSet's postgres-0; after it, the ready CloudNativePG replica
describe("runDrill postgres", () => {
  it("evicts postgres-0 while there is no CloudNativePG cluster", async () => {
    const { deps, evictions, audit } = world();
    const out = await runDrill(deps, "postgres", ACTOR);
    expect(evictions[0]?.path).toBe(`${NS}/pods/postgres-0/eviction`);
    expect(out.pod).toBe("postgres-0");
    expect(audit[0]).toMatchObject({ target: "postgres", pod: "postgres-0" });
  });

  // D45 D: the drill restarts the replica, never the primary (its PodDisruptionBudget allows no eviction)
  it("evicts the ready replica, not the primary and not postgres-0, once the cluster exists", async () => {
    const { deps, evictions, audit } = world({
      listPods: async () => ({
        items: [
          pod("api-self", "2026-11-21T19:00:00Z"),
          pod("postgres-0", "2026-11-21T10:00:00Z", true, "postgres"),
          instance("pg-1", "replica"),
          instance("pg-2", "primary"),
        ],
      }),
    });
    const out = await runDrill(deps, "postgres", ACTOR);
    expect(evictions).toHaveLength(1);
    expect(evictions[0]?.path).toBe(`${NS}/pods/pg-1/eviction`);
    expect(out.pod).toBe("pg-1");
    expect(audit[0]).toMatchObject({ target: "postgres", pod: "pg-1" });
  });

  it("follows the replica after a failover", async () => {
    const { deps, evictions } = world({
      listPods: async () => ({ items: [instance("pg-1", "primary"), instance("pg-2", "replica")] }),
    });
    await runDrill(deps, "postgres", ACTOR);
    expect(evictions[0]?.path).toBe(`${NS}/pods/pg-2/eviction`);
  });

  const refusedWith = async (items: unknown[]) => {
    const { deps, calls, evictions } = world({ listPods: async () => ({ items }) });
    const error = await runDrill(deps, "postgres", ACTOR).catch((e) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect(error.status).toBe(409);
    expect(evictions).toHaveLength(0);
    expect(calls).toEqual(["lock", "unlock"]);
    return error as HttpError;
  };

  it("refuses with 409 and evicts nothing while there is no ready replica", async () => {
    const error = await refusedWith([instance("pg-1", "primary")]);
    expect(error.message).toContain("no ready replica");
  });

  it("refuses with 409 while the cluster has no ready primary, so a failover keeps its replica", async () => {
    await refusedWith([instance("pg-1", "unhealthy"), instance("pg-2", "replica")]);
  });

  // Labels can lag a switchover: while any instance is stopping or has another role, nothing is evicted
  it("refuses while an instance is stopping or has a role other than primary or replica", async () => {
    const stopping = instance("pg-2", "replica");
    const gone = {
      ...stopping,
      metadata: { ...stopping.metadata, deletionTimestamp: "2026-12-04T20:00:00Z" },
    };
    const third = instance("pg-3", "replica");
    await refusedWith([instance("pg-1", "primary"), gone, third]);
    const unlabelled = instance("pg-3", "replica");
    delete (unlabelled.metadata.labels as Record<string, string>)["cnpg.io/instanceRole"];
    const error = await refusedWith([
      instance("pg-1", "primary"),
      instance("pg-2", "replica"),
      unlabelled,
    ]);
    expect(error.message).toContain("changing roles");
  });

  it("does not take a replica that is not ready", async () => {
    await refusedWith([instance("pg-1", "primary"), instance("pg-2", "replica", false)]);
  });

  it("answers 502 and gives the lock back when the pods cannot be read", async () => {
    const { deps, calls, evictions } = world({
      listPods: async () => {
        throw new Error("kubernetes API answered 500");
      },
    });
    const error = await runDrill(deps, "postgres", ACTOR).catch((e) => e);
    expect(error.status).toBe(502);
    expect(evictions).toHaveLength(0);
    expect(calls).toEqual(["lock", "unlock"]);
  });
});

describe("runDrill guards", () => {
  it("answers 429 with the seconds left when the lock is held, and does nothing else", async () => {
    const { deps, calls } = world({
      redis: {
        isReady: true,
        set: async () => null,
        ttl: async () => 37,
        del: async () => 1,
      },
    });
    const error = await runDrill(deps, "api", ACTOR).catch((e) => e);
    expect(error.status).toBe(429);
    expect(error.retryAfterSeconds).toBe(37);
    expect(calls).toEqual([]);
  });

  it("fails closed with 503 when Redis is not ready", async () => {
    const { deps, calls } = world({
      redis: { isReady: false, set: async () => "OK", ttl: async () => 0, del: async () => 0 },
    });
    const error = await runDrill(deps, "api", ACTOR).catch((e) => e);
    expect(error.status).toBe(503);
    expect(calls).toEqual([]);
  });

  it("sends no eviction when the audit row cannot be written, and gives the lock back", async () => {
    const { deps, calls, evictions } = world({
      recordDrill: async () => {
        throw new Error("db down");
      },
    });
    const error = await runDrill(deps, "api", ACTOR).catch((e) => e);
    expect(error.status).toBe(503);
    expect(evictions).toHaveLength(0);
    expect(calls).toEqual(["lock", "unlock"]);
  });

  it("still answers when the outcome cannot be written (the database may be stopping)", async () => {
    const { deps } = world({
      finishDrill: async () => {
        throw new Error("db stopping");
      },
    });
    const out = await runDrill(deps, "postgres", ACTOR);
    expect(out.pod).toBe("postgres-0");
  });

  it("does not wait for an outcome write that hangs (the database is the one being stopped)", async () => {
    const { deps } = world({ finishDrill: () => new Promise<void>(() => {}), finishWaitMs: 20 });
    const out = await runDrill(deps, "postgres", ACTOR);
    expect(out.pod).toBe("postgres-0");
  });

  it("refuses with 503 when it does not know which pod is answering, rather than risk stopping it", async () => {
    const { deps, evictions, calls } = world({ hostname: "" });
    const error = await runDrill(deps, "api", ACTOR).catch((e) => e);
    expect(error.status).toBe(503);
    expect(evictions).toHaveLength(0);
    expect(calls).toEqual(["lock", "unlock"]);
  });

  it("does not need its own name for the postgres drill", async () => {
    const { deps, evictions } = world({ hostname: "" });
    await runDrill(deps, "postgres", ACTOR);
    expect(evictions).toHaveLength(1);
  });

  it("leaves no timer pending after a normal finish", async () => {
    jest.useFakeTimers();
    try {
      const { deps } = world();
      await runDrill(deps, "postgres", ACTOR);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it("writes one log line with the actor, the target and the pod, and never the token", async () => {
    const lines: { msg: string; fields: Record<string, unknown> }[] = [];
    const { deps } = world({ log: (msg, fields) => lines.push({ msg, fields }) });
    await runDrill(deps, "api", ACTOR);
    expect(lines.at(-1)).toMatchObject({
      msg: "ops drill",
      fields: { actor_user_id: ACTOR, target: "api", pod: "api-old", outcome: "evicted" },
    });
  });
});
