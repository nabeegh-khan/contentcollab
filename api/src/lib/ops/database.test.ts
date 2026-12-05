import { describe, expect, it } from "@jest/globals";
import {
  DATABASE_SQL,
  databaseFrom,
  databaseSource,
  readingFrom,
  type DatabaseReading,
} from "./database.js";
import { REPLICATION_SQL } from "./replication.js";

// The PostgreSQL card (D41): the pure transform and the source's transaction, with a fake pool.
const MINUTE_MS = 60_000;

const reading = (over: Partial<DatabaseReading> = {}): DatabaseReading => ({
  active: 1,
  idle: 4,
  idleInTransaction: 0,
  other: 0,
  maxConnections: 100,
  commits: 1000,
  rollbacks: 10,
  sizeBytes: 9_000_000,
  longestQuerySeconds: null,
  ...over,
});

const row = (over: Record<string, unknown> = {}) => ({
  active: 2,
  idle: 5,
  idle_in_transaction: 1,
  other: 0,
  max_connections: 100,
  commits: "123456",
  rollbacks: "78",
  size_bytes: "8912345",
  longest_seconds: 1.25,
  ...over,
});

describe("readingFrom", () => {
  it("turns the row into numbers, bigint strings included", () => {
    expect(readingFrom(row())).toEqual({
      active: 2,
      idle: 5,
      idleInTransaction: 1,
      other: 0,
      maxConnections: 100,
      commits: 123456,
      rollbacks: 78,
      sizeBytes: 8912345,
      longestQuerySeconds: 1.25,
    });
  });

  it("keeps a null longest statement when none is running", () => {
    expect(readingFrom(row({ longest_seconds: null })).longestQuerySeconds).toBeNull();
  });

  it("refuses a row that is not the statistics row", () => {
    expect(() => readingFrom(undefined)).toThrow(/database/);
    expect(() => readingFrom(row({ commits: null }))).toThrow(/database/);
    expect(() => readingFrom(row({ max_connections: "many" }))).toThrow(/database/);
  });
});

describe("databaseFrom", () => {
  it("adds the connections up and keeps the limit", () => {
    const card = databaseFrom(
      reading({ active: 2, idle: 5, idleInTransaction: 1, other: 1 }),
      null,
      0,
    );
    expect(card.connections).toEqual({
      active: 2,
      idle: 5,
      idleInTransaction: 1,
      other: 1,
      total: 9,
      max: 100,
    });
  });

  it("gives no rate on the first reading", () => {
    const card = databaseFrom(reading(), null, 0);
    expect(card.commitsPerMinute).toBeNull();
    expect(card.rollbacksPerMinute).toBeNull();
  });

  it("gives per-minute rates from two readings", () => {
    const previous = { atMs: 0, commits: 1000, rollbacks: 10 };
    const card = databaseFrom(reading({ commits: 1060, rollbacks: 13 }), previous, MINUTE_MS / 2);
    expect(card.commitsPerMinute).toBe(120);
    expect(card.rollbacksPerMinute).toBe(6);
  });

  it("gives no rate when a counter went down (a statistics reset)", () => {
    const previous = { atMs: 0, commits: 5000, rollbacks: 10 };
    const card = databaseFrom(reading({ commits: 20, rollbacks: 12 }), previous, MINUTE_MS);
    expect(card.commitsPerMinute).toBeNull();
    expect(card.rollbacksPerMinute).toBeNull();
  });

  it("gives no rate when no time has passed", () => {
    const previous = { atMs: 5, commits: 1000, rollbacks: 10 };
    expect(databaseFrom(reading({ commits: 1001 }), previous, 5).commitsPerMinute).toBeNull();
  });

  it("carries size and the longest statement", () => {
    const card = databaseFrom(reading({ sizeBytes: 42, longestQuerySeconds: 3.5 }), null, 0);
    expect(card.sizeBytes).toBe(42);
    expect(card.longestQuerySeconds).toBe(3.5);
  });
});

describe("DATABASE_SQL", () => {
  it("reads no query text", () => {
    expect(DATABASE_SQL).not.toMatch(/\bquery\b(?!_start)/);
  });
});

// A pool whose one client records every statement; `fail` makes the statement that matches it throw
function fakePool(fail?: RegExp, rows: unknown[] = [row()], standbyRows: unknown[] = []) {
  const statements: string[] = [];
  const released: unknown[] = [];
  const client = {
    query: async (text: string) => {
      statements.push(text);
      if (fail && fail.test(text)) throw new Error("boom");
      if (text === DATABASE_SQL) return { rows };
      return { rows: text === REPLICATION_SQL ? standbyRows : [] };
    },
    release: (error?: unknown) => {
      released.push(error);
    },
  };
  return { statements, released, pool: { connect: async () => client } };
}

describe("databaseSource", () => {
  it("reads inside a read-only transaction under pg_read_all_stats, and commits", async () => {
    const { pool, statements, released } = fakePool();
    await databaseSource(pool, () => 0)();
    expect(statements).toEqual([
      "BEGIN READ ONLY",
      "SET LOCAL ROLE pg_read_all_stats",
      "SET LOCAL statement_timeout = '800ms'",
      DATABASE_SQL,
      "SAVEPOINT replication",
      REPLICATION_SQL,
      "RELEASE SAVEPOINT replication",
      "COMMIT",
    ]);
    expect(released).toEqual([undefined]);
  });

  // The replication lines are extra: their failure must not take the counters down with them
  it("keeps the card when the replication read fails, and says replication is not available", async () => {
    const { pool, statements, released } = fakePool(/pg_stat_replication/);
    const card = await databaseSource(pool, () => 0)();
    expect(card.standbys).toBeNull();
    expect(statements).toContain("ROLLBACK TO SAVEPOINT replication");
    expect(statements.at(-1)).toBe("COMMIT");
    expect(released).toEqual([undefined]);
  });

  it("keeps the card when a replication row is not the expected shape", async () => {
    const { pool } = fakePool(undefined, [row()], [{ application_name: 7 }]);
    const card = await databaseSource(pool, () => 0)();
    expect(card.standbys).toBeNull();
    expect(card.connections.total).toBeGreaterThanOrEqual(0);
  });

  it("still fails the card when the statistics read itself fails", async () => {
    const { pool } = fakePool(/pg_stat_activity/);
    await expect(databaseSource(pool, () => 0)()).rejects.toThrow("boom");
  });

  // D45 A: the standbys streaming from the primary, read in the same transaction
  it("carries the standbys from pg_stat_replication", async () => {
    const standby = {
      application_name: "pg-2",
      state: "streaming",
      sync_state: "async",
      lag_bytes: "0",
      replay_lag_seconds: null,
    };
    const { pool } = fakePool(undefined, [row()], [standby]);
    const card = await databaseSource(pool, () => 0)();
    expect(card.standbys).toEqual([
      { name: "pg-2", state: "streaming", syncState: "async", lagBytes: 0, replayLagSeconds: null },
    ]);
  });

  it("rolls back and releases the client when the read fails", async () => {
    const { pool, statements, released } = fakePool(/pg_stat_activity/);
    await expect(databaseSource(pool, () => 0)()).rejects.toThrow("boom");
    expect(statements.at(-1)).toBe("ROLLBACK");
    expect(released).toEqual([undefined]);
  });

  it("drops the client from the pool when even the rollback fails", async () => {
    const { pool, released } = fakePool(/pg_stat_activity|ROLLBACK/);
    await expect(databaseSource(pool, () => 0)()).rejects.toThrow("boom");
    expect(released).toHaveLength(1);
    expect(released[0]).toBeInstanceOf(Error);
  });

  // A dead connection fails at BEGIN already: it must not go back to the pool either
  it("drops the client when BEGIN and the rollback fail", async () => {
    const { pool, released } = fakePool(/^BEGIN|ROLLBACK/);
    await expect(databaseSource(pool, () => 0)()).rejects.toThrow("boom");
    expect(released[0]).toBeInstanceOf(Error);
  });

  it("gives a rate on the second read from the first one", async () => {
    let commits = 100;
    let nowMs = 0;
    const statsPool = {
      connect: async () => ({
        query: async (text: string) => ({
          rows: text === DATABASE_SQL ? [row({ commits: String(commits), rollbacks: "0" })] : [],
        }),
        release: () => undefined,
      }),
    };
    const read = databaseSource(statsPool, () => nowMs);
    expect((await read()).commitsPerMinute).toBeNull();
    commits = 130;
    nowMs = MINUTE_MS;
    expect((await read()).commitsPerMinute).toBe(30);
  });

  it("does not start a read while the last one still runs", async () => {
    let finish: () => void = () => undefined;
    const slowPool = {
      connect: () =>
        new Promise<never>((_, reject) => {
          finish = () => reject(new Error("late"));
        }),
    };
    const read = databaseSource(slowPool, () => 0);
    const first = read();
    await expect(read()).rejects.toThrow(/still running/);
    finish();
    await expect(first).rejects.toThrow("late");
  });
});
