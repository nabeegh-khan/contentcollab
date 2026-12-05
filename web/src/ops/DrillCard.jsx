// The restart drill as one action bar (D31, demo polish 24 Nov): ask first, then evict one pod, and watch
// Kubernetes replace it. `children` (the Grafana link) sit in the same bar, so one row holds every demo action.
import { useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client.js";
import { startDrill } from "./api.js";

const TICK_MS = 1000;
const MS_PER_SECOND = 1000;
const UNAUTHORIZED = 401;

// D45 D: on the CloudNativePG cluster the database drill restarts the replica, named here
function replicaChoice(pod) {
  if (!pod) {
    return {
      button: "Restart the database replica",
      question: "Restart the database replica?",
      text: "There is no replica ready right now, so the drill will be refused; the primary is never restarted. Try again once the replica is back.",
    };
  }
  return {
    button: `Restart the database replica (${pod})`,
    question: `Restart the database replica ${pod}?`,
    text: `The replica ${pod} will stop. The primary keeps serving the app, so users are not affected; CloudNativePG starts ${pod} again and it catches up from the primary. Data stays on its volume.`,
  };
}

const CHOICES = {
  postgres: {
    button: "Restart the database pod",
    question: "Restart the database pod?",
    text: "The database pod will stop. With two copies, the second copy takes over within seconds; with one, Kubernetes starts it again and the app pauses for about 30 seconds. Data stays on its volume.",
  },
  api: {
    button: "Restart an API pod",
    question: "Restart an API pod?",
    text: "One API pod will stop. Kubernetes will start a new one. Users are not affected: the other pod keeps serving.",
  },
};

// What the person sees for a refusal: the server's own sentence (it is plain), or a plain fallback
function refusal(error) {
  if (error instanceof ApiError) {
    if (error.status === UNAUTHORIZED) return "Your session has ended. Sign out and sign in again.";
    // No code means the answer was not the API's JSON (a proxy's page): its text would not be a sentence
    if (error.code === null) return "The server did not answer. Try again.";
    return error.message;
  }
  return "Something went wrong. Try again.";
}

const toMs = (iso) => {
  const ms = Date.parse(iso ?? "");
  return Number.isFinite(ms) ? ms : null;
};

export default function DrillCard({ token, nextAllowedAt, onStarted, database, children }) {
  const choices =
    database?.kind === "replica" ? { ...CHOICES, postgres: replicaChoice(database.pod) } : CHOICES;
  const [asking, setAsking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [problem, setProblem] = useState(null);
  const [localDeadline, setLocalDeadline] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const sending = useRef(false);
  const cancelButton = useRef(null);
  const restartButton = useRef(null);
  const opener = useRef(null);
  const status = useRef(null);
  const returnFocus = useRef(false);
  const stillAsking = useRef(false);

  useEffect(() => {
    let tick;
    const run = () => {
      setNow(Date.now());
      tick = setTimeout(run, TICK_MS);
    };
    tick = setTimeout(run, TICK_MS);
    return () => clearTimeout(tick);
  }, []);

  // Cancel has the focus when the dialog opens, so Enter never starts a drill by accident; Escape closes
  // it wherever the focus is
  useEffect(() => {
    if (!asking) return undefined;
    cancelButton.current?.focus();
    const onKey = (event) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [asking]);

  // After a drill the buttons are disabled, so the result message takes the focus
  useEffect(() => {
    if (done) status.current?.focus();
  }, [done]);

  stillAsking.current = asking !== null;

  // Back to the button that opened the dialog, once the dialog's own buttons are gone
  useEffect(() => {
    if (!asking && returnFocus.current) {
      returnFocus.current = false;
      opener.current?.focus();
    }
  }, [asking]);

  function close() {
    returnFocus.current = true;
    setAsking(null);
  }

  // The deadline of a drill started here is counted from this browser's clock using the server's own
  // interval; the snapshot's value is the server's clock, so a laptop clock that is far off can still
  // lock or unlock the card until the next drill (a known limit)
  const serverNext = toMs(nextAllowedAt);
  const deadline = Math.max(serverNext ?? 0, localDeadline ?? 0);
  const waitSeconds = Math.max(
    0,
    Math.ceil((deadline - Math.max(now, Date.now())) / MS_PER_SECOND),
  );

  function keepTabInside(event) {
    if (event.key !== "Tab") return;
    const active = document.activeElement;
    if (event.shiftKey && active === cancelButton.current) {
      event.preventDefault();
      restartButton.current?.focus();
    } else if (!event.shiftKey && active === restartButton.current) {
      event.preventDefault();
      cancelButton.current?.focus();
    }
  }

  async function confirm() {
    if (sending.current || !asking) return;
    sending.current = true;
    setBusy(true);
    setProblem(null);
    let result;
    try {
      result = await startDrill(token, asking);
    } catch (error) {
      setDone(null);
      setProblem(refusal(error));
      // Only if the dialog is still open: after a Cancel the flag was already spent
      if (stillAsking.current) returnFocus.current = true;
      setAsking(null);
      return;
    } finally {
      sending.current = false;
      setBusy(false);
    }
    const interval = (toMs(result.nextAllowedAt) ?? NaN) - (toMs(result.startedAt) ?? NaN);
    setLocalDeadline(Number.isFinite(interval) ? Date.now() + interval : null);
    setDone(
      `Kubernetes is stopping pod ${result.pod ?? "a pod"}. A new one will start: watch the events below.`,
    );
    setAsking(null);
    try {
      onStarted?.();
    } catch {
      // The drill has started; a failing refresh hook must not read as a refusal
    }
  }

  return (
    <div className="ops-actionbar" role="group" aria-label="Operations actions">
      <div className="ops-actionrow">
        {Object.entries(choices).map(([target, choice]) => (
          <button
            key={target}
            type="button"
            className="ops-action"
            disabled={waitSeconds > 0 || busy}
            onClick={(event) => {
              opener.current = event.currentTarget;
              setAsking(target);
            }}
          >
            {choice.button}
          </button>
        ))}
        {children}
      </div>
      {waitSeconds > 0 && <p>Next drill allowed in {waitSeconds} s</p>}
      {done && (
        <p role="status" tabIndex={-1} ref={status}>
          {done}
        </p>
      )}
      {problem && <p role="alert">{problem}</p>}
      {asking && (
        <div
          className="ops-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ops-dialog-title"
          onKeyDown={keepTabInside}
        >
          <h3 id="ops-dialog-title">{choices[asking].question}</h3>
          <p>{choices[asking].text}</p>
          <button type="button" ref={cancelButton} onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            ref={restartButton}
            className="ops-danger"
            disabled={busy || waitSeconds > 0}
            onClick={confirm}
          >
            Restart
          </button>
        </div>
      )}
    </div>
  );
}
