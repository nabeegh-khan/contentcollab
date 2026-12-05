// The replication lines of the PostgreSQL card (D45 A): one row per standby streaming from the primary, read
// from pg_stat_replication in the card's read-only pg_read_all_stats transaction. The app connects through
// pg-rw, so the session is on the primary, where pg_current_wal_lsn() is defined. No query text is selected.

export interface Standby {
  /** The standby's application_name: CloudNativePG sets it to the instance's pod name (pg-2). */
  name: string;
  /** streaming, catchup, startup, backup or stopping; "unknown" when the session may not read it. */
  state: string;
  /** async, potential, sync or quorum; "unknown" when the session may not read it. */
  syncState: string;
  /** WAL bytes the primary has written that the standby has not replayed yet. */
  lagBytes: number | null;
  /** Seconds of replay lag; PostgreSQL sets it to null while the standby is idle. */
  replayLagSeconds: number | null;
}

export const REPLICATION_SQL = `SELECT
  r.application_name,
  r.state,
  r.sync_state,
  pg_wal_lsn_diff(pg_current_wal_lsn(), r.replay_lsn)::bigint AS lag_bytes,
  extract(epoch FROM r.replay_lag)::float8 AS replay_lag_seconds
FROM pg_stat_replication r`;

const UNKNOWN = "unknown";

class BadRow extends Error {
  constructor() {
    super("replication: a row was not the expected shape");
  }
}

function text(value: unknown): string {
  if (value === null || value === undefined) return UNKNOWN;
  if (typeof value !== "string") throw new BadRow();
  return value;
}

// A count or a bigint (pg returns bigint as a string), or null when it cannot be read
function amount(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = typeof value === "string" ? Number(value) : value;
  if (typeof number !== "number" || !Number.isFinite(number) || number < 0) throw new BadRow();
  return number;
}

function standbyFrom(row: unknown): Standby {
  if (typeof row !== "object" || row === null) throw new BadRow();
  const r = row as Record<string, unknown>;
  if (typeof r.application_name !== "string") throw new BadRow();
  return {
    name: r.application_name,
    state: text(r.state),
    syncState: text(r.sync_state),
    lagBytes: amount(r.lag_bytes),
    replayLagSeconds: amount(r.replay_lag_seconds),
  };
}

/** The standbys in name order; an empty list when no replica is connected. */
export function standbysFrom(rows: unknown[]): Standby[] {
  return rows.map(standbyFrom).sort((a, b) => a.name.localeCompare(b.name));
}
