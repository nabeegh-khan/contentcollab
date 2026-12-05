// "Share by link" on the document page (ARCHITECTURE D46): owners create an expiring link with a role,
// copy its address, and revoke live links. Others see nothing, since the shares routes are owner-only.
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client.js";
import { getDocument } from "../api/documents.js";
import { createLink, listLinks, revokeLink } from "../api/links.js";
import { linkHash } from "../route.js";
import { roleLabel } from "./roles.js";

const ROLES = ["viewer", "commenter"];
const HOUR_SECONDS = 3600;
const DAY_SECONDS = 24 * HOUR_SECONDS;
const WEEK_SECONDS = 7 * DAY_SECONDS;
const EXPIRIES = [
  { seconds: HOUR_SECONDS, label: "1 hour" },
  { seconds: DAY_SECONDS, label: "1 day" },
  { seconds: WEEK_SECONDS, label: "7 days" },
];
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const COPY_REFUSED = "The browser did not allow the copy. Select the address and copy it.";

function refusal(error) {
  if (error instanceof ApiError) {
    if (error.status === HTTP_UNAUTHORIZED)
      return "Your session has ended. Sign out and sign in again.";
    if (error.status === HTTP_FORBIDDEN) return "Only the owner of a document can share it.";
    return error.message;
  }
  return "Something went wrong. Try again.";
}

// The address someone else opens: this app's page with the link route in the hash (never sent to a server)
function addressFor(linkToken) {
  return `${window.location.origin}${window.location.pathname}${linkHash(linkToken)}`;
}

function expiryText(expiresAt) {
  return expiresAt ? `expires ${new Date(expiresAt).toLocaleString()}` : "no expiry";
}

// True once GET /documents/:id says the caller owns the document
function useIsOwner(token, documentId) {
  const [isOwner, setIsOwner] = useState(false);
  useEffect(() => {
    let alive = true;
    setIsOwner(false);
    getDocument(token, documentId)
      .then((doc) => {
        if (alive) setIsOwner(doc?.role === "owner");
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [token, documentId]);
  return isOwner;
}

function LiveLinks({ links, onRevoke }) {
  if (links.length === 0) return <p>No live links.</p>;
  return (
    <ul className="link-list">
      {links.map((link) => (
        <li key={link.id}>
          <span>
            {roleLabel(link.role)}, {expiryText(link.expiresAt)}
          </span>{" "}
          <button
            type="button"
            aria-label={`Revoke ${roleLabel(link.role)} link`}
            onClick={() => onRevoke(link.id)}
          >
            Revoke
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function LinkSharePanel({ token, documentId }) {
  const isOwner = useIsOwner(token, documentId);
  const [role, setRole] = useState(ROLES[0]);
  const [seconds, setSeconds] = useState(EXPIRIES[0].seconds);
  // The link just created: its share id, so a revoke of it also clears its address
  const [created, setCreated] = useState(null);
  const [links, setLinks] = useState([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [copied, setCopied] = useState(false);
  const addressField = useRef(null);

  const refresh = useCallback(() => {
    listLinks(token, documentId)
      .then(setLinks)
      .catch((error) => setProblem(refusal(error)));
  }, [token, documentId]);

  useEffect(() => {
    if (isOwner) refresh();
  }, [isOwner, refresh]);

  if (!isOwner) return null;

  async function create(event) {
    event.preventDefault();
    setProblem(null);
    setCopied(false);
    setBusy(true);
    try {
      const share = await createLink(token, documentId, { role, seconds });
      setCreated({ id: share.id, address: addressFor(share.linkToken) });
      refresh();
    } catch (error) {
      setProblem(refusal(error));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    setProblem(null);
    setCopied(false);
    try {
      await navigator.clipboard.writeText(created.address);
      setCopied(true);
    } catch {
      setProblem(COPY_REFUSED);
      addressField.current?.select();
    }
  }

  async function revoke(shareId) {
    setProblem(null);
    try {
      await revokeLink(token, documentId, shareId);
      setLinks((current) => current.filter((link) => link.id !== shareId));
      setCreated((current) => (current?.id === shareId ? null : current));
    } catch (error) {
      setProblem(refusal(error));
    }
  }

  return (
    <section className="card">
      <h3>Share by link</h3>
      <form onSubmit={create}>
        <label className="field">
          <span>Role for the link</span>
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            {ROLES.map((name) => (
              <option key={name} value={name}>
                {roleLabel(name)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Link expires after</span>
          <select value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
            {EXPIRIES.map((choice) => (
              <option key={choice.seconds} value={choice.seconds}>
                {choice.label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={busy}>
          Create link
        </button>
      </form>
      {created && (
        <div className="link-address">
          <label className="field">
            <span>Link address</span>
            <input ref={addressField} type="text" readOnly value={created.address} />
          </label>
          <button type="button" onClick={copy}>
            Copy
          </button>
          {copied && <p className="success">Copied.</p>}
        </div>
      )}
      {problem && <p role="alert">{problem}</p>}
      <h4>Live links</h4>
      <LiveLinks links={links} onRevoke={revoke} />
    </section>
  );
}
