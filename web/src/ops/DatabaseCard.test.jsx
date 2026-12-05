// The PostgreSQL card of the Operations page (D41): every value as text, "measuring" before a rate exists.
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import DatabaseCard from "./DatabaseCard.jsx";

const card = (over = {}) => ({
  connections: { active: 2, idle: 5, idleInTransaction: 1, other: 0, total: 8, max: 100 },
  commitsPerMinute: 42.5,
  rollbacksPerMinute: 0,
  sizeBytes: 9_437_184,
  longestQuerySeconds: 1.25,
  ...over,
});

const snapshot = (database, over = {}) => ({
  database,
  errors: {},
  storage: { claim: { capacity: "5Gi" }, diskUsedPercent: null },
  ...over,
});

const region = () => within(screen.getByRole("region", { name: "PostgreSQL primary and standby" }));

describe("DatabaseCard", () => {
  it("shows the connections by state against the limit", () => {
    render(<DatabaseCard data={snapshot(card())} />);
    expect(
      region().getByText("Connections: 8 of 100 (2 active, 5 idle, 1 idle in transaction)"),
    ).toBeTruthy();
  });

  it("names the other connections when there are any, so the parts add up", () => {
    const connections = { active: 2, idle: 5, idleInTransaction: 1, other: 2, total: 10, max: 100 };
    render(<DatabaseCard data={snapshot(card({ connections }))} />);
    expect(
      region().getByText(
        "Connections: 10 of 100 (2 active, 5 idle, 1 idle in transaction, 2 other)",
      ),
    ).toBeTruthy();
  });

  it("shows commits and rollbacks per minute", () => {
    render(<DatabaseCard data={snapshot(card())} />);
    expect(region().getByText("Commits: 42.5 a minute")).toBeTruthy();
    expect(region().getByText("Rollbacks: 0 a minute")).toBeTruthy();
  });

  it("says measuring before a rate exists", () => {
    render(
      <DatabaseCard data={snapshot(card({ commitsPerMinute: null, rollbacksPerMinute: null }))} />,
    );
    expect(region().getByText("Commits: measuring")).toBeTruthy();
    expect(region().getByText("Rollbacks: measuring")).toBeTruthy();
  });

  it("shows the size and the longest running statement", () => {
    render(<DatabaseCard data={snapshot(card())} />);
    expect(region().getByText("Database size: 9.0 MB")).toBeTruthy();
    expect(region().getByText("Longest running statement: 1.3 s")).toBeTruthy();
  });

  it("says when no statement is running", () => {
    render(<DatabaseCard data={snapshot(card({ longestQuerySeconds: null }))} />);
    expect(region().getByText("Longest running statement: no statement running")).toBeTruthy();
  });

  it("shows the volume line, measured or not", () => {
    const { unmount } = render(<DatabaseCard data={snapshot(card())} />);
    expect(region().getByText("Volume: 5Gi claim, used share not measured")).toBeTruthy();
    unmount();
    render(
      <DatabaseCard
        data={snapshot(card(), { storage: { claim: { capacity: "5Gi" }, diskUsedPercent: 37.6 } })}
      />,
    );
    expect(region().getByText("Volume: 5Gi claim, 38% used")).toBeTruthy();
  });

  it("says not available, with the API's reason, when the read failed", () => {
    render(<DatabaseCard data={snapshot(null, { errors: { database: "unavailable" } })} />);
    expect(region().getByRole("status").textContent).toBe("Not available: unavailable");
  });

  // D45 A: which instance is primary and which is replica, where each runs, and how far behind the replica is
  const instance = (pod, role, node) => ({ component: "postgres", pod, role, node, ready: true });
  const instances = [
    instance("pg-1", "primary", "default-368do2"),
    instance("pg-2", "replica", "default-3aodxs"),
  ];
  const streaming = (over = {}) => ({
    name: "pg-2",
    state: "streaming",
    syncState: "async",
    lagBytes: 0,
    replayLagSeconds: null,
    ...over,
  });

  it("names the primary and its node", () => {
    render(
      <DatabaseCard
        data={snapshot(card({ standbys: [streaming()] }), { containers: instances })}
      />,
    );
    expect(region().getByText("Primary: pg-1 on node default-368do2")).toBeTruthy();
  });

  it("names the replica, its node, its replication state and its lag", () => {
    render(
      <DatabaseCard
        data={snapshot(card({ standbys: [streaming()] }), { containers: instances })}
      />,
    );
    expect(
      region().getByText(
        "Replica: pg-2 on node default-3aodxs, streaming (asynchronous), 0 B behind, replay lag: none, idle",
      ),
    ).toBeTruthy();
  });

  it("shows a measured lag in bytes and seconds", () => {
    const standbys = [streaming({ lagBytes: 2_621_440, replayLagSeconds: 0.04 })];
    render(<DatabaseCard data={snapshot(card({ standbys }), { containers: instances })} />);
    expect(
      region().getByText(
        "Replica: pg-2 on node default-3aodxs, streaming (asynchronous), 2.5 MB behind, replay lag: 0.04 s",
      ),
    ).toBeTruthy();
  });

  it("says when a replica pod is not streaming", () => {
    render(<DatabaseCard data={snapshot(card({ standbys: [] }), { containers: instances })} />);
    expect(
      region().getByText("Replica: pg-2 on node default-3aodxs, not streaming from the primary"),
    ).toBeTruthy();
  });

  it("still shows a standby when the pod list could not be read", () => {
    render(
      <DatabaseCard data={snapshot(card({ standbys: [streaming()] }), { containers: null })} />,
    );
    expect(
      region().getByText(
        "Replica: pg-2 on node not available, streaming (asynchronous), 0 B behind, replay lag: none, idle",
      ),
    ).toBeTruthy();
    expect(region().getByText("Primary: not available")).toBeTruthy();
  });

  it("says the replay lag is not measured when the replica is not idle but PostgreSQL gives none", () => {
    const standbys = [streaming({ state: "catchup", lagBytes: 5_242_880 })];
    render(<DatabaseCard data={snapshot(card({ standbys }), { containers: instances })} />);
    expect(
      region().getByText(
        "Replica: pg-2 on node default-3aodxs, catchup (asynchronous), 5.0 MB behind, replay lag: not measured",
      ),
    ).toBeTruthy();
  });

  it("names the other modes, an unknown lag and gigabytes", () => {
    const standbys = [
      streaming({ name: "pg-2", syncState: "sync", lagBytes: null }),
      streaming({
        name: "pg-3",
        syncState: "quorum",
        lagBytes: 3 * 1024 ** 3,
        replayLagSeconds: 2,
      }),
    ];
    render(<DatabaseCard data={snapshot(card({ standbys }), { containers: instances })} />);
    expect(
      region().getByText(
        "Replica: pg-2 on node default-3aodxs, streaming (synchronous), lag unknown, replay lag: not measured",
      ),
    ).toBeTruthy();
    expect(
      region().getByText(
        "Replica: pg-3 on node not available, streaming (quorum), 3.0 GB behind, replay lag: 2 s",
      ),
    ).toBeTruthy();
  });

  it("names the old primary during a failover instead of hiding it", () => {
    const failing = [
      instance("pg-1", "unhealthy", "default-368do2"),
      instance("pg-2", "replica", "default-3aodxs"),
    ];
    render(<DatabaseCard data={snapshot(card({ standbys: [] }), { containers: failing })} />);
    expect(
      region().getByText(
        "Primary: none ready right now (pg-1 on node default-368do2 is unhealthy)",
      ),
    ).toBeTruthy();
  });

  it("says a primary-labelled pod that is not ready is not ready", () => {
    const starting = [
      { ...instance("pg-1", "primary", "default-368do2"), ready: false },
      instance("pg-2", "replica", "default-3aodxs"),
    ];
    render(<DatabaseCard data={snapshot(card({ standbys: [] }), { containers: starting })} />);
    expect(region().getByText("Primary: pg-1 on node default-368do2, not ready")).toBeTruthy();
  });

  it("still shows standbys when the pod list has no labelled instance", () => {
    render(<DatabaseCard data={snapshot(card({ standbys: [streaming()] }), { containers: [] })} />);
    expect(region().getByText("Primary: not available")).toBeTruthy();
    expect(region().getByText(/^Replica: pg-2 on node not available, streaming/)).toBeTruthy();
  });

  it("says replication is not available when the API could not read it", () => {
    render(<DatabaseCard data={snapshot(card({ standbys: null }), { containers: instances })} />);
    expect(
      region().getByText("Replica: pg-2 on node default-3aodxs, replication not available"),
    ).toBeTruthy();
  });

  it("keeps the same line element when only the lag changes between polls", () => {
    const at = (lagBytes) =>
      snapshot(card({ standbys: [streaming({ lagBytes })] }), { containers: instances });
    const { rerender } = render(<DatabaseCard data={at(0)} />);
    const before = region().getByText(/^Replica: pg-2/);
    rerender(<DatabaseCard data={at(2048)} />);
    const after = region().getByText(/^Replica: pg-2/);
    expect(after.textContent).toContain("2.0 KB behind");
    expect(after).toBe(before);
  });

  it("adds no instance lines for a database that is not a CloudNativePG cluster", () => {
    const old = [{ component: "postgres", pod: "postgres-0", role: null, node: "n1" }];
    render(<DatabaseCard data={snapshot(card({ standbys: [] }), { containers: old })} />);
    expect(region().queryByText(/^Primary:/)).toBeNull();
    expect(region().queryByText(/^Replica:/)).toBeNull();
  });

  it("says not available where the snapshot has no database card", () => {
    render(<DatabaseCard data={{ errors: {}, storage: {} }} />);
    expect(region().getByRole("status").textContent).toBe("Not available: no data");
  });
});
