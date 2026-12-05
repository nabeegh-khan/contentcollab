import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { Pool } from "pg";
import { requireServices } from "../reachable.js";
import { databaseSource, inStatsTransaction } from "./database.js";

// D41 against the test PostgreSQL that jest.env.js points at (the CI service container, or the one
// compose.test.yaml publishes): the source reads real numbers under the read-only built-in role.
const REACH_MS = 1000;
const DEFAULT_PG_PORT = 5432;
const POLL_MS = 25;
const POLL_LIMIT_MS = 1000;
const target = {
  host: process.env.DB_HOST ?? "localhost",
  port: Number(process.env.DB_PORT ?? DEFAULT_PG_PORT),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
};

let pool: Pool;

// Waits until the other session's pg_sleep is running, so a slow connect on a CI runner cannot race the read
async function untilSleeping(): Promise<void> {
  const deadline = Date.now() + POLL_LIMIT_MS;
  while (Date.now() < deadline) {
    const { rows } = await pool.query(
      "SELECT 1 FROM pg_stat_activity WHERE state = 'active' AND query LIKE 'SELECT pg_sleep%'",
    );
    if (rows.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error("the other session's statement never started");
}

beforeAll(async () => {
  await requireServices([{ name: "PostgreSQL", host: target.host, port: target.port }], REACH_MS);
  // One client only, so the test after a read gets the very connection the read used
  pool = new Pool({ ...target, max: 1 });
});

afterAll(async () => {
  await pool?.end();
});

describe("databaseSource against PostgreSQL", () => {
  it("reads the connections, the limit, the counters and the size", async () => {
    const card = await databaseSource(pool, Date.now)();
    expect(card.connections.max).toBeGreaterThan(0);
    expect(card.connections.total).toBe(
      card.connections.active +
        card.connections.idle +
        card.connections.idleInTransaction +
        card.connections.other,
    );
    expect(card.sizeBytes).toBeGreaterThan(0);
    expect(card.commitsPerMinute).toBeNull();
    // A server with no replica (CI's): the replication statement runs and finds no standby (D45 A)
    expect(card.standbys).toEqual([]);
    // The SQL's split by state adds up to every client connection but the reading one
    const { rows } = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE backend_type = 'client backend' AND pid <> pg_backend_pid()",
    );
    expect(card.connections.total).toBe(rows[0]?.n);
  });

  it("carries no query text", async () => {
    // A statement with a marker another session runs while the card is read
    const other = new Pool({ ...target, max: 1 });
    try {
      const running = other.query("SELECT pg_sleep(1.5), 'marker-d41-no-text' AS marker");
      await untilSleeping();
      const card = await databaseSource(pool, Date.now)();
      expect(JSON.stringify(card)).not.toContain("marker-d41-no-text");
      expect(card.longestQuerySeconds).not.toBeNull();
      expect(card.connections.active).toBeGreaterThanOrEqual(1);
      await running;
    } finally {
      await other.end();
    }
  });

  it("runs the statement as pg_read_all_stats in a read-only transaction", async () => {
    const client = await pool.connect();
    try {
      const rows = await inStatsTransaction(
        client,
        "SELECT current_user AS who, current_setting('transaction_read_only') AS read_only",
      );
      expect(rows[0]).toEqual({ who: "pg_read_all_stats", read_only: "on" });
    } finally {
      client.release();
    }
  });

  it("refuses a write inside that transaction", async () => {
    const client = await pool.connect();
    try {
      await expect(
        inStatsTransaction(client, "CREATE TEMP TABLE d41_should_not_exist (i int)"),
      ).rejects.toThrow();
    } finally {
      client.release();
    }
  });

  it("hands the pooled connection back as the application user", async () => {
    await databaseSource(pool, Date.now)();
    const { rows } = await pool.query<{ who: string }>("SELECT current_user AS who");
    expect(rows[0]?.who).toBe(target.user);
  });
});
