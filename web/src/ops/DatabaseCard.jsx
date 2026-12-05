// The PostgreSQL card (D41): connections against the limit, transactions a minute, size, the longest running
// statement and the volume line. Every value is text (SEC-7); no query text ever reaches this card. Above them,
// the primary and the replica with their nodes and the replica's lag (D45 A).
import { instanceLines } from "./databaseInstances.js";
import CardHeader from "./CardHeader.jsx";
import { databaseStatus } from "./cardStatus.js";
const BYTES_PER_MB = 1024 * 1024;
const ONE_DECIMAL = 10;

const rateText = (perMinute) =>
  typeof perMinute === "number" ? `${perMinute} a minute` : "measuring";
const secondsText = (seconds) =>
  typeof seconds === "number"
    ? `${Math.round(seconds * ONE_DECIMAL) / ONE_DECIMAL} s`
    : "no statement running";
const sizeText = (bytes) => `${(bytes / BYTES_PER_MB).toFixed(1)} MB`;

function connectionsText({ active, idle, idleInTransaction, other, total, max }) {
  const rest = other > 0 ? `, ${other} other` : "";
  return `Connections: ${total} of ${max} (${active} active, ${idle} idle, ${idleInTransaction} idle in transaction${rest})`;
}

function volumeText(storage) {
  const capacity = storage?.claim?.capacity ?? "size unknown";
  const used = storage?.diskUsedPercent;
  const share = typeof used === "number" ? `${Math.round(used)}% used` : "used share not measured";
  return `Volume: ${capacity} claim, ${share}`;
}

function Body({ card, storage, containers }) {
  return (
    <>
      {instanceLines(containers, card.standbys).map(({ key, text }) => (
        <p key={key}>{text}</p>
      ))}
      <p>{connectionsText(card.connections)}</p>
      <p>{`Commits: ${rateText(card.commitsPerMinute)}`}</p>
      <p>{`Rollbacks: ${rateText(card.rollbacksPerMinute)}`}</p>
      <p>{`Database size: ${sizeText(card.sizeBytes)}`}</p>
      <p>{`Longest running statement: ${secondsText(card.longestQuerySeconds)}`}</p>
      <p>{volumeText(storage)}</p>
      <p>Rates count this page's own reads, a few a minute per open page.</p>
    </>
  );
}

export default function DatabaseCard({ data }) {
  const card = data.database;
  const problem = card ? null : ((data.errors ?? {}).database ?? "no data");
  return (
    <section className="ops-card" aria-labelledby="ops-postgresql">
      <CardHeader
        id="ops-postgresql"
        title="PostgreSQL primary and standby"
        description="CloudNativePG runs the database as two pods: the primary takes every write, the standby streams a copy; each has its own DigitalOcean volume."
        status={databaseStatus(data)}
      />
      {problem ? (
        <p role="status">Not available: {problem}</p>
      ) : (
        <Body card={card} storage={data.storage} containers={data.containers} />
      )}
    </section>
  );
}
