// One text box and a send button, for a new comment, a reply or an edit; keeps its text when sending fails.
// Enter sends and Shift+Enter adds a new line (D51). `quickReplies` adds one-click buttons ({ label, text }).
import { useEffect, useId, useRef, useState } from "react";

const KEY_HINT = "Enter to send, Shift+Enter for a new line.";

// A keydown that belongs to an input method composition must never send. MDN, Element: keydown event,
// "keydown events with IME": check isComposing, and keyCode 229 for the first and last key of one.
function partOfComposition(event) {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}

export default function CommentForm({
  label,
  submitLabel,
  onSubmit,
  onCancel,
  initialText = "",
  quickReplies = [],
  autoFocus = false,
}) {
  const [text, setText] = useState(initialText);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const hintId = useId();
  const box = useRef(null);

  // An edit box takes the focus when it opens, with the caret after the text
  useEffect(() => {
    if (!autoFocus || !box.current) return;
    const end = box.current.value.length;
    box.current.focus();
    box.current.setSelectionRange(end, end);
  }, [autoFocus]);

  // Sends `value`; a blank value is never sent. Only the box's own text is cleared after a send.
  async function send(value, fromBox) {
    const body = value.trim();
    if (!body || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(body);
      if (fromBox) setText("");
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    send(text, true);
  }

  function handleKeyDown(event) {
    if (event.key !== "Enter" || event.shiftKey || partOfComposition(event)) return;
    event.preventDefault(); // a plain Enter never types a new line, held or not
    if (!event.repeat) send(text, true);
  }

  return (
    <form onSubmit={handleSubmit}>
      <label className="field">
        <span>{label}</span>
        <textarea
          ref={box}
          name="body"
          rows={3}
          maxLength={5000}
          value={text}
          aria-describedby={hintId}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={handleKeyDown}
        />
      </label>
      <p id={hintId} className="hint">
        {KEY_HINT}
      </p>
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={busy}>
        {submitLabel}
      </button>
      {quickReplies.map((reply) => (
        <button
          key={reply.label}
          type="button"
          disabled={busy}
          onClick={() => send(reply.text, false)}
        >
          {reply.label}
        </button>
      ))}
      {onCancel && (
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      )}
    </form>
  );
}
