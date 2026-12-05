import { describe, expect, it } from "@jest/globals";
import { componentOf, containersFrom, databaseOf } from "./containers.js";

// The database pods (#207, D43): CloudNativePG instances carry cnpg.io/cluster and cnpg.io/instanceRole
// (labels and values read in the CloudNativePG 1.30 docs, 3 Dec 2026). The old StatefulSet pod carries app=postgres.
const NOW = Date.parse("2026-12-03T20:00:00Z");
const TWO_INSTANCES = 2;

const instance = (name: string, role: string | undefined, over: Record<string, unknown> = {}) => ({
  metadata: {
    name,
    labels: { "cnpg.io/cluster": "pg", ...(role ? { "cnpg.io/instanceRole": role } : {}) },
    ...over,
  },
  spec: { nodeName: name === "pg-1" ? "n1" : "n2" },
  status: {
    phase: "Running",
    startTime: "2026-12-03T19:00:00Z",
    containerStatuses: [{ ready: true, restartCount: 0, state: { running: {} } }],
  },
});

const legacy = {
  metadata: { name: "postgres-0", labels: { app: "postgres" } },
  spec: { nodeName: "n1" },
  status: {
    phase: "Running",
    startTime: "2026-12-01T19:00:00Z",
    containerStatuses: [{ ready: true, restartCount: 0, state: { running: {} } }],
  },
};

describe("componentOf", () => {
  it("calls an instance of the CloudNativePG cluster pg a postgres pod", () => {
    expect(componentOf({ "cnpg.io/cluster": "pg" })).toBe("postgres");
  });

  it("does not call an instance of another cluster a postgres pod", () => {
    expect(componentOf({ "cnpg.io/cluster": "other" })).toBeNull();
  });

  it("still calls the StatefulSet's pod a postgres pod", () => {
    expect(componentOf({ app: "postgres" })).toBe("postgres");
  });
});

describe("containersFrom with the two copies", () => {
  const rows = containersFrom(
    { items: [instance("pg-2", "replica"), instance("pg-1", "primary"), legacy] },
    "api-a",
    NOW,
  );

  it("lists every database pod, the StatefulSet's and both instances", () => {
    expect(rows.map((r) => r.pod)).toEqual(["pg-1", "pg-2", "postgres-0"]);
    expect(rows.every((r) => r.component === "postgres")).toBe(true);
  });

  it("says which instance is the primary and which the replica, and null for the StatefulSet", () => {
    expect(rows.map((r) => r.role)).toEqual(["primary", "replica", null]);
  });

  it("gives other parts no role", () => {
    const [api] = containersFrom(
      { items: [{ metadata: { name: "api-a", labels: { app: "api" } } }] },
      "api-a",
      NOW,
    );
    expect(api?.role).toBeNull();
  });
});

describe("the operator's job pods", () => {
  // initdb, import and join pods carry cnpg.io/cluster too, and stay listed after they finish
  const job = {
    metadata: {
      name: "pg-1-import-x",
      labels: { "cnpg.io/cluster": "pg", "cnpg.io/jobRole": "import" },
    },
    status: { phase: "Succeeded" },
  };

  it("are not database rows", () => {
    expect(componentOf(job.metadata.labels)).toBeNull();
  });

  it("do not count as instances, so the drill still finds postgres-0 while the cluster bootstraps", () => {
    expect(databaseOf({ items: [job, legacy] })).toEqual({
      instances: 0,
      primary: null,
      replica: null,
      settled: true,
    });
  });
});

describe("databaseOf", () => {
  it("finds the ready primary among the instances", () => {
    expect(
      databaseOf({ items: [instance("pg-1", "replica"), instance("pg-2", "primary")] }),
    ).toEqual({
      instances: TWO_INSTANCES,
      primary: "pg-2",
      replica: "pg-1",
      settled: true,
    });
  });

  it("reports no cluster when there are no instances (before the cut-over)", () => {
    expect(databaseOf({ items: [legacy] })).toEqual({
      instances: 0,
      primary: null,
      replica: null,
      settled: true,
    });
  });

  it("reports no primary while the old one is unhealthy during a failover", () => {
    expect(
      databaseOf({ items: [instance("pg-1", "unhealthy"), instance("pg-2", "replica")] }),
    ).toEqual({ instances: TWO_INSTANCES, primary: null, replica: "pg-2", settled: false });
  });

  it("does not take a primary that is stopping or not ready", () => {
    const stopping = instance("pg-1", "primary", { deletionTimestamp: "2026-12-03T20:00:00Z" });
    const notReady = instance("pg-2", "primary");
    notReady.status.containerStatuses = [{ ready: false, restartCount: 0, state: { running: {} } }];
    expect(databaseOf({ items: [stopping] }).primary).toBeNull();
    expect(databaseOf({ items: [notReady] }).primary).toBeNull();
  });

  it("throws on a reply that is not a pod list, as containersFrom does", () => {
    expect(() => databaseOf({})).toThrow("pod list");
  });
});
