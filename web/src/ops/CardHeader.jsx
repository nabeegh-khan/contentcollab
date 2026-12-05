// The head of an Operations card (D52): the cloud component as the title, a status badge where the card has one
// state, and one plain sentence on what the card shows. The badge is a word and a shape, never colour alone.
import { BADGES } from "./cardStatus.js";

export function StatusBadge({ status }) {
  const badge = BADGES[status];
  return (
    <span className={`ops-badge ops-badge-${status}`}>
      <span aria-hidden="true">{badge.shape}</span> {badge.word}
    </span>
  );
}

export default function CardHeader({ id, title, description, status }) {
  return (
    <>
      <div className="ops-card-head">
        <h2 id={id}>{title}</h2>
        {status && <StatusBadge status={status} />}
      </div>
      <p className="ops-desc">{description}</p>
    </>
  );
}
