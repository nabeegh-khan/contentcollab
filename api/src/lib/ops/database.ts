// The PostgreSQL card (D41): connections, transactions, size and the longest running statement, read from
// the statistics views in a read-only transaction under the built-in pg_read_all_stats role. The statement
// selects no query text, so nothing a user typed or stored can reach the card. The same transaction reads the
// standbys streaming from the primary (D45 A).
import { REPLICATION_SQL, standbysFrom, type Standby } from "./replication.js";

const MS_PER_MINUTE = 60_000;
const RATE_DECIMALS = 10;

export interface DatabaseReading {
  active: number;
  idle: number;
  idleInTransaction: number;
  other: number;
  maxConnections: number;
  commits: number;
  rollbacks: number;
  sizeBytes: number;
  /** Seconds the oldest running client statement has run, or null when none runs. */
  longestQuerySeconds: number | null;
}

export interface DatabaseCard {
  connections: {
    active: number;
    idle: number;
    idleInTransaction: number;
    other: number;
    total: number;
    max: number;
  };
  /** Null on the first reading of a replica and after a statistics reset ("measuring"). */
  commitsPerMinute: number | null;
  rollbacksPerMinute: number | null;
  sizeBytes: number;
  longestQuerySeconds: number | null;
  /**
   * The replicas streaming from this primary, by name; empty when none is connected, null when they could not
   * be read (D45 A). The other numbers do not depend on it.
   */
  standbys: Standby[] | null;
}

interface Sample {
  atMs: number;
  commits: number;
  rollbacks: number;
}

// Client sessions only (no autovacuum or other background workers), the reading session left out.
// clock_timestamp, not now(): now() is this transaction's start, which can be older than another's query_start.
export const DATABASE_SQL = `SELECT
  count(*) FILTER (WHERE a.state = 'active')::int AS active,
  count(*) FILTER (WHERE a.state = 'idle')::int AS idle,
  count(*) FILTER (WHERE a.state LIKE 'idle in transaction%')::int AS idle_in_transaction,
  count(*) FILTER (WHERE a.state IS NULL OR (a.state NOT IN ('active', 'idle') AND a.state NOT LIKE 'idle in transaction%'))::int AS other,
  current_setting('max_connections')::int AS max_connections,
  (SELECT d.xact_commit FROM pg_stat_database d WHERE d.datname = current_database()) AS commits,
  (SELECT d.xact_rollback FROM pg_stat_database d WHERE d.datname = current_database()) AS rollbacks,
  pg_database_size(current_database()) AS size_bytes,
  extract(epoch FROM max(clock_timestamp() - a.query_start) FILTER (WHERE a.state = 'active'))::float8 AS longest_seconds
FROM pg_stat_activity a
WHERE a.backend_type = 'client backend' AND a.pid <> pg_backend_pid()`;

const BEGIN = "BEGIN READ ONLY";
const AS_STATS_ROLE = "SET LOCAL ROLE pg_read_all_stats";
// Below the snapshot's 1 s race, so the server cancels a slow read instead of it holding a pool client
const TIMEOUT = "SET LOCAL statement_timeout = '800ms'";

// A count or a bigint: pg returns bigint and numeric as strings
function whole(value: unknown): number {
  const number = typeof value === "string" ? Number(value) : value;
  if (typeof number !== "number" || !Number.isFinite(number) || number < 0) {
    throw new Error("database: the statistics row was not the expected shape");
  }
  return number;
}

export function readingFrom(row: unknown): DatabaseReading {
  if (typeof row !== "object" || row === null) {
    throw new Error("database: no statistics row");
  }
  const r = row as Record<string, unknown>;
  const longest = r.longest_seconds;
  return {
    active: whole(r.active),
    idle: whole(r.idle),
    idleInTransaction: whole(r.idle_in_transaction),
    other: whole(r.other),
    maxConnections: whole(r.max_connections),
    commits: whole(r.commits),
    rollbacks: whole(r.rollbacks),
    sizeBytes: whole(r.size_bytes),
    longestQuerySeconds: longest === null || longest === undefined ? null : whole(longest),
  };
}

// Per minute between two readings, one decimal; none without a previous reading, time or with a reset
function perMinute(now: number, before: number | undefined, elapsedMs: number): number | null {
  if (before === undefined || elapsedMs <= 0 || now < before) return null;
  return Math.round(((now - before) * MS_PER_MINUTE * RATE_DECIMALS) / elapsedMs) / RATE_DECIMALS;
}

export function databaseFrom(
  reading: DatabaseReading,
  previous: Sample | null,
  nowMs: number,
  standbys: Standby[] | null = [],
): DatabaseCard {
  // A reset sets every counter back at once, so a drop in either one makes both differences meaningless
  const reset =
    previous !== null &&
    (reading.commits < previous.commits || reading.rollbacks < previous.rollbacks);
  const base = reset ? null : previous;
  const elapsed = base ? nowMs - base.atMs : 0;
  const { active, idle, idleInTransaction, other } = reading;
  return {
    connections: {
      active,
      idle,
      idleInTransaction,
      other,
      total: active + idle + idleInTransaction + other,
      max: reading.maxConnections,
    },
    commitsPerMinute: perMinute(reading.commits, base?.commits, elapsed),
    rollbacksPerMinute: perMinute(reading.rollbacks, base?.rollbacks, elapsed),
    sizeBytes: reading.sizeBytes,
    longestQuerySeconds: reading.longestQuerySeconds,
    standbys,
  };
}

export interface StatsClient {
  query(text: string): Promise<{ rows: unknown[] }>;
  release(error?: Error): void;
}

export interface StatsPool {
  connect(): Promise<StatsClient>;
}

/** Runs one statement read-only as pg_read_all_stats; the role and the timeout end with the transaction. */
export async function inStatsTransaction(
  client: Pick<StatsClient, "query">,
  statement: string,
): Promise<unknown[]> {
  const [rows] = await statsReads(client, [statement]);
  return rows ?? [];
}

const OPTIONAL = "SAVEPOINT replication";
const OPTIONAL_DONE = "RELEASE SAVEPOINT replication";
const OPTIONAL_UNDO = "ROLLBACK TO SAVEPOINT replication";

// A statement whose failure must not abort the transaction: it runs under a savepoint and gives null
async function optionalRead(
  client: Pick<StatsClient, "query">,
  statement: string,
): Promise<unknown[] | null> {
  await client.query(OPTIONAL);
  try {
    const { rows } = await client.query(statement);
    await client.query(OPTIONAL_DONE);
    return rows;
  } catch {
    // If even this fails, the outer catch rolls the whole transaction back
    await client.query(OPTIONAL_UNDO);
    return null;
  }
}

/**
 * Runs the statements in order in one such transaction and returns each one's rows; then each `optional`
 * statement under a savepoint, whose rows are null when it failed.
 */
export async function statsReads(
  client: Pick<StatsClient, "query">,
  statements: string[],
  optional: string[] = [],
): Promise<(unknown[] | null)[]> {
  try {
    // Inside the try: a dead connection fails here already, and must not go back to the pool
    await client.query(BEGIN);
    await client.query(AS_STATS_ROLE);
    await client.query(TIMEOUT);
    const results: (unknown[] | null)[] = [];
    for (const statement of statements) {
      results.push((await client.query(statement)).rows);
    }
    for (const statement of optional) {
      results.push(await optionalRead(client, statement));
    }
    await client.query("COMMIT");
    return results;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      throw new BrokenClient(error);
    }
    throw error;
  }
}

/** The read failed and so did its rollback: the connection is in an unknown state. */
export class BrokenClient extends Error {
  constructor(readonly original: unknown) {
    super(original instanceof Error ? original.message : String(original));
    this.name = "BrokenClient";
  }
}

// The replication lines are extra: a row that is not the expected shape makes them "not available", not the card
function standbysOrNull(rows: unknown[] | null): Standby[] | null {
  if (rows === null) return null;
  try {
    return standbysFrom(rows);
  } catch {
    return null;
  }
}

/** The card's source: one read at a time, the rates from this replica's previous reading. */
export function databaseSource(pool: StatsPool, now: () => number): () => Promise<DatabaseCard> {
  let previous: Sample | null = null;
  let running = false;
  return async () => {
    if (running) throw new Error("database: the previous read is still running");
    running = true;
    try {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        const [rows, standbyRows] = await statsReads(client, [DATABASE_SQL], [REPLICATION_SQL]);
        const reading = readingFrom(rows?.[0]);
        const atMs = now();
        const card = databaseFrom(reading, previous, atMs, standbysOrNull(standbyRows ?? null));
        previous = { atMs, commits: reading.commits, rollbacks: reading.rollbacks };
        return card;
      } catch (error) {
        if (error instanceof BrokenClient) broken = error;
        throw error;
      } finally {
        // A client whose rollback failed is in an unknown state: the pool drops it instead of reusing it
        client.release(broken);
      }
    } finally {
      running = false;
    }
  };
}
