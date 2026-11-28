import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { Pool } from "pg";
import { requireServices } from "../reachable.js";
import { databaseSource, inStatsTransaction } from "./database.js";

// D41 against the test PostgreSQL that jest.env.js points at (the CI service container, or the one
// compose.test.yaml publishes): the source reads real numbers under the read-only built-in role.
const REACH_MS = 1000;
const DEFAULT_PG_PORT = 5432;
// Long enough for the other session's pg_sleep(1.5) to be running when the card is read
const LET_IT_START_MS = 300;
const target = {
  host: process.env.DB_HOST ?? "localhost",
  port: Number(process.env.DB_PORT ?? DEFAULT_PG_PORT),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
};

let pool: Pool;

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
  });

  it("carries no query text", async () => {
    // A statement with a marker another session runs while the card is read
    const other = new Pool({ ...target, max: 1 });
    try {
      const running = other.query("SELECT pg_sleep(1.5), 'marker-d41-no-text' AS marker");
      await new Promise((resolve) => setTimeout(resolve, LET_IT_START_MS));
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
