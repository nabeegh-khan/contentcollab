// D45 D: which database pod the restart drill names, from the snapshot's container rows (the API applies
// the same rule when it evicts)
import { describe, expect, it } from "vitest";
import { databaseDrill } from "./drillTarget.js";

const row = (pod, role, ready = true) => ({
  component: "postgres",
  pod,
  role,
  ready,
  status: "Running",
});

describe("databaseDrill", () => {
  it("names the ready replica when there is a ready primary", () => {
    expect(databaseDrill([row("pg-1", "primary"), row("pg-2", "replica")])).toEqual({
      kind: "replica",
      pod: "pg-2",
    });
  });

  it("names no pod while there is no ready replica, or no ready primary", () => {
    expect(databaseDrill([row("pg-1", "primary"), row("pg-2", "replica", false)])).toEqual({
      kind: "replica",
      pod: null,
    });
    expect(databaseDrill([row("pg-1", "unhealthy"), row("pg-2", "replica")])).toEqual({
      kind: "replica",
      pod: null,
    });
  });

  it("names no pod while an instance is stopping or has no role yet, as the API refuses then", () => {
    const stopping = { ...row("pg-2", "replica"), status: "Stopping" };
    expect(databaseDrill([row("pg-1", "primary"), stopping, row("pg-3", "replica")])).toEqual({
      kind: "replica",
      pod: null,
    });
    expect(databaseDrill([row("pg-1", "primary"), row("pg-2", null)])).toEqual({
      kind: "replica",
      pod: null,
    });
  });

  it("is the old single pod when there is no cluster, or when the pods are not known", () => {
    expect(databaseDrill([{ component: "postgres", pod: "postgres-0", role: null }])).toEqual({
      kind: "legacy",
      pod: null,
    });
    expect(databaseDrill(null)).toEqual({ kind: "legacy", pod: null });
  });
});
