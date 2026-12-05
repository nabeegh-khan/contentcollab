import { describe, expect, it } from "@jest/globals";
import { REPLICATION_SQL, standbysFrom } from "./replication.js";

// The replication lines of the PostgreSQL card (D45 A): one row of pg_stat_replication per standby.
const LAG_BYTES = 16384;
const REPLAY_LAG_SECONDS = 0.25;
const NOT_A_NAME = 7;
const SHAPE = "expected shape";

const row = (over: Record<string, unknown> = {}) => ({
  application_name: "pg-2",
  state: "streaming",
  sync_state: "async",
  lag_bytes: "0",
  replay_lag_seconds: null,
  ...over,
});

describe("standbysFrom", () => {
  it("reads each standby's name, state, mode and lag", () => {
    const rows = [row({ lag_bytes: String(LAG_BYTES), replay_lag_seconds: REPLAY_LAG_SECONDS })];
    expect(standbysFrom(rows)).toEqual([
      {
        name: "pg-2",
        state: "streaming",
        syncState: "async",
        lagBytes: LAG_BYTES,
        replayLagSeconds: REPLAY_LAG_SECONDS,
      },
    ]);
  });

  it("keeps a null replay lag: PostgreSQL clears it when the replica is idle", () => {
    expect(standbysFrom([row()])[0]?.replayLagSeconds).toBeNull();
  });

  it("returns no standby when no replica is connected", () => {
    expect(standbysFrom([])).toEqual([]);
  });

  it("orders standbys by name", () => {
    const names = standbysFrom([row({ application_name: "pg-3" }), row()]).map((s) => s.name);
    expect(names).toEqual(["pg-2", "pg-3"]);
  });

  it("says unknown for a column the session may not read, instead of failing the card", () => {
    const [standby] = standbysFrom([row({ state: null, sync_state: null, lag_bytes: null })]);
    expect(standby).toEqual({
      name: "pg-2",
      state: "unknown",
      syncState: "unknown",
      lagBytes: null,
      replayLagSeconds: null,
    });
  });

  // A bad value must not take the whole card down: the connection and size lines still matter
  it("reads a name the session may not see as unknown", () => {
    expect(standbysFrom([row({ application_name: null })])[0]?.name).toBe("unknown");
  });

  it("reads a negative lag (a race between the two LSN reads) as not measured", () => {
    expect(standbysFrom([row({ lag_bytes: "-1" })])[0]?.lagBytes).toBeNull();
  });

  it("refuses a row that is not the expected shape", () => {
    expect(() => standbysFrom([row({ application_name: NOT_A_NAME })])).toThrow(SHAPE);
    expect(() => standbysFrom([null])).toThrow(SHAPE);
  });
});

describe("REPLICATION_SQL", () => {
  it("never calls pg_current_wal_lsn on a server in recovery, and leaves out base backups", () => {
    expect(REPLICATION_SQL).toContain("WHEN pg_is_in_recovery() THEN NULL");
    expect(REPLICATION_SQL).toContain("r.state IS DISTINCT FROM 'backup'");
  });

  it("reads pg_stat_replication and selects no query text", () => {
    expect(REPLICATION_SQL).toContain("FROM pg_stat_replication");
    expect(REPLICATION_SQL).not.toContain("query");
  });
});
