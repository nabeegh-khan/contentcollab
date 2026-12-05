// The status badge of each Operations card (D52): Healthy, Degraded, Down or No data, read from the snapshot.
import { describe, expect, it } from "vitest";
import {
  BADGES,
  alertsStatus,
  databaseStatus,
  functionStatus,
  hpaStatus,
  nodesStatus,
  podsStatus,
  queueStatus,
  storageStatus,
  trafficStatus,
  workloadsStatus,
} from "./cardStatus.js";

const pod = (status, extra = {}) => ({ pod: `p-${Math.random()}`, status, ...extra });

describe("BADGES", () => {
  it("gives every state a word and a shape, so colour is never the only signal", () => {
    expect(BADGES.healthy).toMatchObject({ word: "Healthy", shape: "●" });
    expect(BADGES.degraded).toMatchObject({ word: "Degraded", shape: "▲" });
    expect(BADGES.down).toMatchObject({ word: "Down", shape: "■" });
    expect(BADGES.unknown).toMatchObject({ word: "No data", shape: "○" });
  });
});

describe("podsStatus", () => {
  it("is healthy when every pod runs", () => {
    expect(podsStatus({ containers: [pod("Running"), pod("Running")] })).toBe("healthy");
  });
  it("is degraded when some pods do not run", () => {
    expect(podsStatus({ containers: [pod("Running"), pod("CrashLoopBackOff")] })).toBe("degraded");
  });
  it("is down when no pod runs", () => {
    expect(podsStatus({ containers: [pod("Pending")] })).toBe("down");
    expect(podsStatus({ containers: [] })).toBe("down");
  });
  it("has no data when the pod list could not be read", () => {
    expect(podsStatus({ containers: null })).toBe("unknown");
  });
});

describe("workloadsStatus", () => {
  it("is healthy when every workload has all its copies", () => {
    expect(workloadsStatus({ workloads: [{ ready: 2, desired: 2 }] })).toBe("healthy");
  });
  it("is degraded when one is short", () => {
    expect(
      workloadsStatus({
        workloads: [
          { ready: 1, desired: 2 },
          { ready: 1, desired: 1 },
        ],
      }),
    ).toBe("degraded");
  });
  it("is down when none has a ready copy", () => {
    expect(workloadsStatus({ workloads: [{ ready: 0, desired: 1 }] })).toBe("down");
  });
  it("has no data without a list", () => {
    expect(workloadsStatus({})).toBe("unknown");
  });
});

describe("databaseStatus", () => {
  const db = { connections: {} };
  it("is healthy when the primary and the standby run", () => {
    const containers = [pod("Running", { role: "primary" }), pod("Running", { role: "replica" })];
    expect(databaseStatus({ database: db, containers })).toBe("healthy");
  });
  it("is degraded when the standby does not run", () => {
    const containers = [pod("Running", { role: "primary" }), pod("Pending", { role: "replica" })];
    expect(databaseStatus({ database: db, containers })).toBe("degraded");
  });
  it("is down when the primary does not run", () => {
    const containers = [pod("Pending", { role: "primary" }), pod("Running", { role: "replica" })];
    expect(databaseStatus({ database: db, containers })).toBe("down");
  });
  it("has no data when the database could not be read", () => {
    expect(databaseStatus({ database: null, containers: [] })).toBe("unknown");
  });
});

describe("storageStatus", () => {
  const ok = {
    storage: {
      claim: { phase: "Bound" },
      diskUsedPercent: 6,
      backup: { lastRun: { result: "Succeeded" } },
    },
    alerts: { thresholdPercent: 80 },
  };
  it("is healthy with a bound claim, room on the disk and a good backup", () => {
    expect(storageStatus(ok)).toBe("healthy");
  });
  it("is degraded when the last backup failed or the disk is past the alert line", () => {
    expect(
      storageStatus({
        ...ok,
        storage: { ...ok.storage, backup: { lastRun: { result: "Failed" } } },
      }),
    ).toBe("degraded");
    expect(storageStatus({ ...ok, storage: { ...ok.storage, diskUsedPercent: 91 } })).toBe(
      "degraded",
    );
  });
  it("is down when the claim is not bound", () => {
    expect(storageStatus({ ...ok, storage: { ...ok.storage, claim: { phase: "Lost" } } })).toBe(
      "down",
    );
  });
  it("has no data without a claim", () => {
    expect(storageStatus({ storage: {} })).toBe("unknown");
  });
});

describe("hpaStatus", () => {
  it("is healthy when the copies match the target", () => {
    expect(hpaStatus({ hpa: { currentReplicas: 2, desiredReplicas: 2 } })).toBe("healthy");
  });
  it("is degraded while it is still scaling", () => {
    expect(hpaStatus({ hpa: { currentReplicas: 2, desiredReplicas: 3 } })).toBe("degraded");
  });
  it("is down with no copy", () => {
    expect(hpaStatus({ hpa: { currentReplicas: 0, desiredReplicas: 2 } })).toBe("down");
  });
  it("has no data without the autoscaler", () => {
    expect(hpaStatus({ hpa: null })).toBe("unknown");
  });
});

describe("nodesStatus", () => {
  it("is healthy under the alert threshold", () => {
    expect(
      nodesStatus({
        alerts: { thresholdPercent: 80 },
        nodes: [{ cpuPercent: 16, memoryPercent: 66 }],
      }),
    ).toBe("healthy");
  });
  it("is degraded when a node is over the alert threshold", () => {
    expect(
      nodesStatus({
        alerts: { thresholdPercent: 80 },
        nodes: [{ cpuPercent: 16, memoryPercent: 92 }],
      }),
    ).toBe("degraded");
  });
  it("has no data without nodes", () => {
    expect(nodesStatus({ nodes: [] })).toBe("unknown");
    expect(nodesStatus({})).toBe("unknown");
  });
});

describe("trafficStatus", () => {
  it("is healthy with few errors and a fast p95", () => {
    expect(
      trafficStatus({ traffic: { requestsPerSecond: 1, errorPercent5m: 0, p95Seconds: 0.013 } }),
    ).toBe("healthy");
    expect(
      trafficStatus({ traffic: { noTraffic: true, requestsPerSecond: 0, errorPercent5m: null } }),
    ).toBe("healthy");
  });
  it("is degraded above 1% errors or a p95 of 1 s", () => {
    expect(
      trafficStatus({ traffic: { requestsPerSecond: 1, errorPercent5m: 2, p95Seconds: 0.01 } }),
    ).toBe("degraded");
    expect(
      trafficStatus({ traffic: { requestsPerSecond: 1, errorPercent5m: 0, p95Seconds: 1.2 } }),
    ).toBe("degraded");
  });
  it("has no data without traffic", () => {
    expect(trafficStatus({ traffic: null })).toBe("unknown");
  });
});

describe("functionStatus", () => {
  it("is healthy when the last comparison was answered by the function", () => {
    expect(
      functionStatus({ functions: { configured: true, invocations: [{ outcome: "function" }] } }),
    ).toBe("healthy");
  });
  it("is degraded when the last comparison fell back to the API", () => {
    expect(
      functionStatus({ functions: { configured: true, invocations: [{ outcome: "fallback" }] } }),
    ).toBe("degraded");
  });
  it("has no data when it is not configured or not called yet", () => {
    expect(functionStatus({ functions: { configured: false, invocations: [] } })).toBe("unknown");
    expect(functionStatus({ functions: { configured: true, invocations: [] } })).toBe("unknown");
    expect(functionStatus({})).toBe("unknown");
  });
});

describe("alertsStatus", () => {
  const rows = [{ valuePercent: 14, thresholdPercent: 80 }];
  it("is healthy when every value is under its threshold and no rule fires", () => {
    expect(alertsStatus({ alerts: { rows, firingRules: 0 } })).toBe("healthy");
  });
  it("is degraded when a value is over or a rule fires", () => {
    expect(
      alertsStatus({
        alerts: { rows: [{ valuePercent: 85, thresholdPercent: 80 }], firingRules: 0 },
      }),
    ).toBe("degraded");
    expect(alertsStatus({ alerts: { rows, firingRules: 1 } })).toBe("degraded");
  });
  it("has no data without alerts", () => {
    expect(alertsStatus({})).toBe("unknown");
  });
});

describe("queueStatus", () => {
  it("is healthy when Redis answered with a depth", () => {
    expect(queueStatus({ queue: { depth: 0 } })).toBe("healthy");
  });
  it("has no data without a depth", () => {
    expect(queueStatus({ queue: { depth: null } })).toBe("unknown");
  });
});

// Blind verifier findings (5 December): the badges agree with the health summary and the alerts table
describe("badge rules agree with the rest of the page", () => {
  it("alerts: no data when nothing is measured and the firing count is unknown", () => {
    expect(
      alertsStatus({
        alerts: {
          thresholdPercent: 80,
          rows: [{ valuePercent: null, thresholdPercent: 80 }],
          firingRules: null,
        },
        storage: {},
      }),
    ).toBe("unknown");
  });

  it("alerts: degraded when the database volume is over the line (F1)", () => {
    expect(
      alertsStatus({
        alerts: {
          thresholdPercent: 80,
          rows: [{ metric: "CPU", valuePercent: 10, thresholdPercent: 80 }],
          firingRules: 0,
        },
        storage: { diskUsedPercent: 91 },
      }),
    ).toBe("degraded");
  });

  it("nodes: uses the alert threshold, so a node over it is degraded here and Over in the alerts table", () => {
    const data = {
      alerts: { thresholdPercent: 80 },
      nodes: [{ cpuPercent: 85, memoryPercent: 10 }],
    };
    expect(nodesStatus(data)).toBe("degraded");
    expect(nodesStatus({ ...data, nodes: [{ cpuPercent: 80, memoryPercent: 10 }] })).toBe(
      "healthy",
    );
  });

  it("traffic: follows the health summary's 5-minute errors, also in a quiet minute", () => {
    expect(
      trafficStatus({ traffic: { noTraffic: true, requestsPerSecond: 0, errorPercent5m: 3 } }),
    ).toBe("degraded");
  });

  it("traffic: no data with live traffic but no p95", () => {
    expect(
      trafficStatus({ traffic: { requestsPerSecond: 2, errorPercent5m: 0, p95Seconds: null } }),
    ).toBe("unknown");
  });

  it("traffic: no data without a request series", () => {
    expect(trafficStatus({ traffic: { requestsPerSecond: null } })).toBe("unknown");
  });

  it("database: no data when the pod list could not be read", () => {
    expect(databaseStatus({ database: { connections: {} }, containers: null })).toBe("unknown");
  });
});
