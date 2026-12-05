// The instance lines of the PostgreSQL card (D45 A): which CloudNativePG instance is primary and which is
// replica, the node each runs on (from the pod list), and how far each replica is behind (pg_stat_replication).
const KIB = 1024;
const MIB = KIB * KIB;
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
  return `${(bytes / MIB).toFixed(1)} MB`;
}

const lagText = (seconds) =>
  typeof seconds === "number" ? `${Math.round(seconds * HUNDREDTHS) / HUNDREDTHS} s` : "none, idle";

function streamingText(standby) {
  const mode = MODES[standby.syncState] ?? `mode ${standby.syncState}`;
  const behind =
    typeof standby.lagBytes === "number" ? `${bytesText(standby.lagBytes)} behind` : "lag unknown";
  return `${standby.state} (${mode}), ${behind}, replay lag: ${lagText(standby.replayLagSeconds)}`;
}

const nodeText = (row) => `on node ${row?.node ?? NOT_AVAILABLE}`;

function replicaLine(name, row, standby) {
  const where = `Replica: ${name} ${nodeText(row)}`;
  return standby
    ? `${where}, ${streamingText(standby)}`
    : `${where}, not streaming from the primary`;
}

/**
 * One line for the primary and one per replica; none for a database that is not a CloudNativePG cluster.
 * `containers` is the snapshot's pod rows (null when they could not be read); `standbys` the card's list.
 */
export function instanceLines(containers, standbys = []) {
  const instances = (containers ?? []).filter((c) => c.component === "postgres" && c.role);
  if (instances.length === 0 && (containers || standbys.length === 0)) return [];
  const primary = instances.find((c) => c.role === "primary");
  const primaryLine = containers
    ? `Primary: ${primary ? `${primary.pod} ${nodeText(primary)}` : "none ready right now"}`
    : `Primary: ${NOT_AVAILABLE}`;
  const byName = new Map(standbys.map((s) => [s.name, s]));
  const replicaPods = instances.filter((c) => c.role === "replica").map((c) => c.pod);
  const names = [...new Set([...replicaPods, ...byName.keys()])].sort();
  const rowOf = (name) => instances.find((c) => c.pod === name);
  return [primaryLine, ...names.map((name) => replicaLine(name, rowOf(name), byName.get(name)))];
}
