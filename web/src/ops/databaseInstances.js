// The instance lines of the PostgreSQL card (D45 A): which CloudNativePG instance is primary and which is
// replica, the node each runs on (from the pod list), and how far each replica is behind (pg_stat_replication).
const KIB = 1024;
const MIB = KIB * KIB;
const GIB = MIB * KIB;
const HUNDREDTHS = 100;
const NOT_AVAILABLE = "not available";

const MODES = {
  async: "asynchronous",
  sync: "synchronous",
  potential: "potential synchronous",
  quorum: "quorum",
};

function bytesText(bytes) {
  if (bytes < KIB) return `${bytes} B`;
  if (bytes < MIB) return `${(bytes / KIB).toFixed(1)} KB`;
  if (bytes < GIB) return `${(bytes / MIB).toFixed(1)} MB`;
  return `${(bytes / GIB).toFixed(1)} GB`;
}

// PostgreSQL clears replay_lag when the replica is idle, and also has none before its first sample: only a
// streaming replica with nothing left to replay is called idle
function lagText(standby) {
  const seconds = standby.replayLagSeconds;
  if (typeof seconds === "number") return `${Math.round(seconds * HUNDREDTHS) / HUNDREDTHS} s`;
  return standby.state === "streaming" && standby.lagBytes === 0 ? "none, idle" : "not measured";
}

function streamingText(standby) {
  const mode = MODES[standby.syncState] ?? `mode ${standby.syncState}`;
  const behind =
    typeof standby.lagBytes === "number" ? `${bytesText(standby.lagBytes)} behind` : "lag unknown";
  return `${standby.state} (${mode}), ${behind}, replay lag: ${lagText(standby)}`;
}

const where = (row) => `${row.pod} on node ${row.node ?? NOT_AVAILABLE}`;

function replicaLine(name, row, standby, readable) {
  const place = `Replica: ${name} on node ${row?.node ?? NOT_AVAILABLE}`;
  if (!readable) return `${place}, replication ${NOT_AVAILABLE}`;
  return standby
    ? `${place}, ${streamingText(standby)}`
    : `${place}, not streaming from the primary`;
}

function primaryLine(containers, instances) {
  if (!containers || instances.length === 0) return `Primary: ${NOT_AVAILABLE}`;
  const primary = instances.find((c) => c.role === "primary");
  if (primary) return `Primary: ${where(primary)}${primary.ready === false ? ", not ready" : ""}`;
  // During a failover the old primary is labelled unhealthy until the operator has promoted the replica
  const old = instances.find((c) => c.role === "unhealthy");
  return `Primary: none ready right now${old ? ` (${where(old)} is unhealthy)` : ""}`;
}

/**
 * One line for the primary and one per replica, each with a stable key; none for a database that is not a
 * CloudNativePG cluster. `containers` is the snapshot's pod rows (null when they could not be read);
 * `standbys` the card's list from pg_stat_replication, null when the API could not read it.
 */
export function instanceLines(containers, standbys = []) {
  const instances = (containers ?? []).filter((c) => c.component === "postgres" && c.role);
  const readable = Array.isArray(standbys);
  const known = readable ? standbys : [];
  if (instances.length === 0 && known.length === 0) return [];
  const byName = new Map(known.map((s) => [s.name, s]));
  const replicaPods = instances.filter((c) => c.role === "replica").map((c) => c.pod);
  const names = [...new Set([...replicaPods, ...byName.keys()])].sort();
  const rowOf = (name) => instances.find((c) => c.pod === name);
  return [
    { key: "primary", text: primaryLine(containers, instances) },
    ...names.map((name) => ({
      key: `replica-${name}`,
      text: replicaLine(name, rowOf(name), byName.get(name), readable),
    })),
  ];
}
