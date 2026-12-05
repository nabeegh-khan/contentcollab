// The rows of the Workloads card (D44): live values from the snapshot, fixed wording for kind and meaning.
import { describe, expect, it } from "vitest";
import { scheduleInWords, workloadRows } from "./workloads.js";

const NOW = Date.parse("2026-12-01T20:00:00Z");

const data = (over = {}) => ({
  generatedAt: "2026-12-01T20:00:00.000Z",
  errors: {},
  workloads: [
    { component: "api", desired: 3, ready: 2 },
    { component: "web", desired: 2, ready: 2 },
    { component: "worker", desired: 1, ready: 1 },
    { component: "postgres", desired: 1, ready: 1 },
    { component: "redis", desired: 1, ready: 0 },
    { component: "gateway", desired: 1, ready: 1 },
  ],
  hpa: {
    minReplicas: 2,
    maxReplicas: 5,
    cpuPercent: 12,
    cpuTargetPercent: 70,
  },
  storage: {
    claim: { name: "data-postgres-0", phase: "Bound", capacity: "5Gi" },
    backup: {
      schedule: "0 3 * * *",
      timeZone: "America/Toronto",
      lastScheduledAt: "2026-12-01T08:00:00Z",
      lastSucceededAt: "2026-12-01T08:00:13Z",
      lastRun: { name: "db-backup-1", result: "Succeeded", finishedAt: "2026-12-01T08:00:13Z" },
    },
  },
  ...over,
});

const byPart = (rows) => Object.fromEntries(rows.map((row) => [row.part, row]));

describe("scheduleInWords", () => {
  it("says a daily night schedule with the city of its time zone", () => {
    expect(scheduleInWords("0 3 * * *", "America/Toronto")).toBe("every night at 3:00am Toronto");
  });

  it("says daytime hours as day, pm hours with pm, and keeps minutes", () => {
    expect(scheduleInWords("30 14 * * *", "America/Toronto")).toBe("every day at 2:30pm Toronto");
    expect(scheduleInWords("0 0 * * *", "Etc/UTC")).toBe("every night at 12:00am UTC");
    expect(scheduleInWords("0 12 * * *", "America/New_York")).toBe("every day at 12:00pm New York");
  });

  it("never states a time that does not exist, and pins the night, morning and evening hours", () => {
    expect(scheduleInWords("60 25 * * *", "Etc/UTC")).toBe("schedule 60 25 * * * (Etc/UTC)");
    expect(scheduleInWords("5 24 * * *", "Etc/UTC")).toBe("schedule 5 24 * * * (Etc/UTC)");
    expect(scheduleInWords("0 5 * * *", "Etc/UTC")).toBe("every night at 5:00am UTC");
    expect(scheduleInWords("0 6 * * *", "Etc/UTC")).toBe("every day at 6:00am UTC");
    expect(scheduleInWords("0 22 * * *", "Etc/UTC")).toBe("every day at 10:00pm UTC");
  });

  it("says the cluster clock when the CronJob has no time zone", () => {
    expect(scheduleInWords("0 3 * * *", null)).toBe("every night at 3:00am (cluster clock)");
  });

  it("gives the schedule as written when it is not a plain daily one, and null when there is none", () => {
    expect(scheduleInWords("*/15 * * * *", "America/Toronto")).toBe(
      "schedule */15 * * * * (America/Toronto)",
    );
    expect(scheduleInWords("0 3 * * 1", "America/Toronto")).toBe(
      "schedule 0 3 * * 1 (America/Toronto)",
    );
    expect(scheduleInWords(null, "America/Toronto")).toBeNull();
    expect(scheduleInWords("", null)).toBeNull();
  });
});

describe("workloadRows", () => {
  it("lists the parts in the order of the talk, each with its kind", () => {
    const rows = workloadRows(data(), NOW);
    expect(rows.map((r) => [r.part, r.kind])).toEqual([
      ["postgres", "StatefulSet"],
      ["api", "Deployment, autoscaled"],
      ["web", "Deployment"],
      ["worker", "Deployment"],
      ["redis", "Deployment"],
      ["gateway", "Deployment"],
      ["db-backup", "CronJob"],
    ]);
  });

  it("reads ready and desired live, as ready/desired", () => {
    const rows = byPart(workloadRows(data(), NOW));
    expect(rows.postgres.ready).toBe("1/1");
    expect(rows.api.ready).toBe("2/3");
    expect(rows.redis.ready).toBe("0/1");
  });

  it("names the database disk size from the claim", () => {
    const row = byPart(workloadRows(data(), NOW)).postgres;
    expect(row.meaning).toBe("Keeps its own disk (5Gi); a restarted pod gets the same disk back");
  });

  // D45 B: the database is the CloudNativePG Cluster pg, with its instances and their nodes
  const clusterData = (containers) =>
    data({
      workloads: [{ component: "postgres", desired: 2, ready: 2, cluster: "pg" }],
      storage: { claim: { name: "pg-1", phase: "Bound", capacity: "5Gi" } },
      containers,
    });
  const instance = (pod, role, node) => ({ component: "postgres", pod, role, node, ready: true });

  it("describes the database as the CloudNativePG cluster, with its primary and replica on their nodes", () => {
    const rows = byPart(
      workloadRows(
        clusterData([
          instance("pg-1", "primary", "default-368do2"),
          instance("pg-2", "replica", "default-3aodxs"),
        ]),
        NOW,
      ),
    );
    expect(rows.postgres.kind).toBe("CloudNativePG cluster pg");
    expect(rows.postgres.ready).toBe("2/2");
    expect(rows.postgres.meaning).toBe(
      "2 instances, each on its own disk (5Gi): primary pg-1 on default-368do2, replica pg-2 on default-3aodxs",
    );
  });

  it("says when a node or the pod list is not known", () => {
    const rows = byPart(
      workloadRows(
        clusterData([instance("pg-1", "primary", "n1"), instance("pg-2", "replica", null)]),
        NOW,
      ),
    );
    expect(rows.postgres.meaning).toBe(
      "2 instances, each on its own disk (5Gi): primary pg-1 on n1, replica pg-2 on node not available",
    );
    const none = byPart(workloadRows(clusterData(null), NOW));
    expect(none.postgres.meaning).toBe(
      "2 instances, each on its own disk (5Gi): pods not available",
    );
  });

  it("says one instance, names an unhealthy old primary, and counts instances it cannot list", () => {
    const one = data({
      workloads: [{ component: "postgres", desired: 1, ready: 1, cluster: "pg" }],
      storage: { claim: { name: "pg-1", phase: "Bound", capacity: "5Gi" } },
      containers: [instance("pg-1", "primary", "n1")],
    });
    expect(byPart(workloadRows(one, NOW)).postgres.meaning).toBe(
      "1 instance, on its own disk (5Gi): primary pg-1 on n1",
    );
    const failing = byPart(workloadRows(clusterData([instance("pg-1", "unhealthy", "n1")]), NOW));
    expect(failing.postgres.meaning).toBe(
      "2 instances, each on its own disk (5Gi): pg-1 on n1 (unhealthy); 1 not listed",
    );
  });

  it("gives the autoscaler range, trigger and the CPU now for the api", () => {
    const row = byPart(workloadRows(data(), NOW)).api;
    expect(row.meaning).toBe(
      "Holds no data; 2 to 5 copies, adds copies above 70% CPU (CPU now 12%)",
    );
  });

  it("says the schedule in words and the last run with its result for the backup", () => {
    const row = byPart(workloadRows(data(), NOW))["db-backup"];
    expect(row.ready).toBe("every night at 3:00am Toronto");
    expect(row.meaning).toBe("Nightly copy of the database. Last run: succeeded 11 h 59 min ago");
  });

  it("has plain fixed wording for web, worker, redis and gateway", () => {
    const rows = byPart(workloadRows(data(), NOW));
    expect(rows.web.meaning).toBe("Serves the pages people see; holds no data");
    expect(rows.worker.meaning).toBe(
      "Does the slow jobs in the background from the Redis queue: share and mention emails",
    );
    expect(rows.redis.meaning).toBe(
      "Short-term memory for the queue and live updates; no disk, so it starts empty",
    );
    expect(rows.gateway.meaning).toBe(
      "The front door: takes traffic from outside and sends it to web or api",
    );
  });

  it("shows not available where a value cannot be read, and never throws", () => {
    const rows = byPart(
      workloadRows(
        data({
          workloads: null,
          hpa: null,
          storage: { claim: null, backup: null },
          errors: { workloads: "unavailable" },
        }),
        NOW,
      ),
    );
    expect(rows.postgres.ready).toBe("not available");
    expect(rows.postgres.meaning).toBe(
      "Keeps its own disk (size not available); a restarted pod gets the same disk back",
    );
    expect(rows.api.ready).toBe("not available");
    expect(rows.api.meaning).toBe("Holds no data; copies and CPU: not available");
    expect(rows["db-backup"].ready).toBe("not available");
    expect(rows["db-backup"].meaning).toBe("Nightly copy of the database. Last run: not available");
  });

  it("shows not available for one part the list does not hold, and for a CPU that is not read yet", () => {
    const rows = byPart(
      workloadRows(
        data({
          workloads: [{ component: "api", desired: 2, ready: 2 }],
          hpa: { minReplicas: 2, maxReplicas: 5, cpuPercent: null, cpuTargetPercent: 70 },
        }),
        NOW,
      ),
    );
    expect(rows.web.ready).toBe("not available");
    expect(rows.api.ready).toBe("2/2");
    expect(rows.api.meaning).toBe(
      "Holds no data; 2 to 5 copies, adds copies above 70% CPU (CPU now not read yet)",
    );
  });

  it("copes with a snapshot that has no storage or errors at all", () => {
    expect(() => workloadRows({ generatedAt: "2026-12-01T20:00:00.000Z" }, NOW)).not.toThrow();
    expect(workloadRows({}, NOW)).toHaveLength(7);
  });
});
