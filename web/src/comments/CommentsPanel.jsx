// The comments of one version: load, post, reply, edit, resolve, delete, Approve, and live changes from
// other tabs (D28, D51).
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client.js";
import { createComment, deleteComment, updateComment } from "../api/comments.js";
import { useToasts } from "../toasts/ToastProvider.jsx";
import CommentBody from "./CommentBody.jsx";
import CommentForm from "./CommentForm.jsx";
import { authorLabel, buildThreads } from "./thread.js";
import useRealtime from "./useRealtime.js";
import { formatClock, relativeTime } from "./time.js";

// The roles POST .../comments accepts (api/src/routes/comments.ts, createCommentRoles); Approve is for them
const COMMENTING_ROLES = ["owner", "editor", "commenter"];
const APPROVE = [{ label: "Approve", text: "Approved" }];

const LIVE_TEXT = {
  connecting: "Connecting for live updates...",
  live: "Live: new comments appear here as they are posted.",
  reconnecting: "Reconnecting...",
  offline: "Not live: reload the page to see new comments.",
  error: "Live updates are not available for this version.",
};

// A readable message for a failed call. Only posting is refused by role; resolving and deleting
// are also refused by authorship, so those say so without naming a cause
function failureMessage(error, what) {
  if (error instanceof ApiError && error.status === 403) {
    return what === "comment"
      ? "Your role on this document cannot comment."
      : `You are not allowed to ${what}.`;
  }
  return error instanceof ApiError ? error.message : "Something went wrong. Try again.";
}

export default function CommentsPanel({
  token,
  user,
  role,
  documentId,
  versionId,
  connect,
  onVersionCreated,
}) {
  const [replyTo, setReplyTo] = useState(null);
  const [editing, setEditing] = useState(null);
  // Each own comment's Edit button, so focus can go back to it when its edit box closes
  const editButtons = useRef(new Map());
  const focusAfterEdit = useRef(null);

  function closeEdit(id) {
    focusAfterEdit.current = id;
    setEditing(null);
  }

  useEffect(() => {
    if (editing !== null || focusAfterEdit.current === null) return;
    editButtons.current.get(focusAfterEdit.current)?.focus();
    focusAfterEdit.current = null;
  }, [editing]);
  const [actionError, setActionError] = useState(null);
  const { notify } = useToasts();

  const wasLive = useRef(false);
  const lost = useRef(false);

  const handleEvent = useCallback(
    (event, payload) => {
      if (event === "comment:created" && payload.authorId !== user.id) {
        const who = authorLabel(payload.authorId, user.id, payload.authorDisplayName);
        notify({ kind: "info", text: `${who} commented.` });
      }
    },
    [notify, user.id],
  );

  const handleState = useCallback(
    (state) => {
      if (state === "live") {
        if (lost.current) notify({ kind: "success", text: "Live updates are back." });
        lost.current = false;
        wasLive.current = true;
      } else if ((state === "reconnecting" || state === "offline") && wasLive.current) {
        if (!lost.current) notify({ kind: "error", text: "Live updates lost." });
        lost.current = true;
      } else if ((state === "error" || state === "offline") && !wasLive.current) {
        notify({ kind: "error", text: "Live updates are not available." });
        wasLive.current = true;
      }
    },
    [notify],
  );

  const { comments, loadState, liveState, mentioned, setMentioned, apply } = useRealtime({
    token,
    documentId,
    versionId,
    connect,
    onVersionCreated,
    onEvent: handleEvent,
    onState: handleState,
  });

  // The relative times ("2 min ago") move on without a reload: the clock ticks every 30 seconds
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);

  async function post(body, parentId) {
    try {
      const created = await createComment(token, documentId, versionId, { body, parentId });
      apply("comment:created", created);
      setReplyTo(null);
    } catch (error) {
      throw new Error(failureMessage(error, "comment"));
    }
  }

  async function run(action, what) {
    setActionError(null);
    try {
      await action();
    } catch (error) {
      setActionError(failureMessage(error, what));
    }
  }

  const toggleResolved = (root) =>
    run(async () => {
      const updated = await updateComment(token, documentId, root.id, { resolved: !root.resolved });
      apply("comment:updated", updated);
    }, "resolve this thread");

  async function saveEdit(comment, body) {
    try {
      const updated = await updateComment(token, documentId, comment.id, { body });
      apply("comment:updated", updated);
      closeEdit(comment.id);
    } catch (error) {
      throw new Error(failureMessage(error, "edit this comment"));
    }
  }

  const remove = (comment) => {
    if (!window.confirm("Delete this comment?")) return;
    return run(async () => {
      await deleteComment(token, documentId, comment.id);
      apply("comment:deleted", { id: comment.id });
    }, "delete this comment");
  };

  function renderComment(comment, root) {
    return (
      <div className="comment">
        <p className="comment-meta">
          <span>{authorLabel(comment.authorId, user.id, comment.authorDisplayName)}</span>{" "}
          <time dateTime={comment.createdAt}>
            {formatClock(comment.createdAt)} ({relativeTime(comment.createdAt, now)})
          </time>
          {comment.editedAt && (
            <>
              {" "}
              <span className="edited">(edited)</span>
            </>
          )}
          {comment === root && comment.resolved && <span className="badge">Resolved</span>}
        </p>
        {editing === comment.id ? (
          <CommentForm
            label="Edit comment"
            submitLabel="Save"
            initialText={comment.body}
            onSubmit={(body) => saveEdit(comment, body)}
            onCancel={() => closeEdit(comment.id)}
            autoFocus
          />
        ) : (
          <CommentBody body={comment.body} />
        )}
        <p className="comment-actions">
          {comment === root && replyTo !== comment.id && (
            <button type="button" onClick={() => setReplyTo(comment.id)}>
              Reply
            </button>
          )}
          {comment === root && comment.authorId === user.id && (
            <button type="button" onClick={() => toggleResolved(comment)}>
              {comment.resolved ? "Reopen" : "Resolve"}
            </button>
          )}
          {comment.authorId === user.id && editing !== comment.id && (
            <button
              type="button"
              ref={(node) => {
                if (node) editButtons.current.set(comment.id, node);
                else editButtons.current.delete(comment.id);
              }}
              onClick={() => setEditing(comment.id)}
            >
              Edit
            </button>
          )}
          {comment.authorId === user.id && (
            <button type="button" onClick={() => remove(comment)}>
              Delete
            </button>
          )}
        </p>
      </div>
    );
  }

  const threads = buildThreads(comments);

  return (
    <section className="card comments">
      <h3>Comments</h3>
      <p className={`hint live live-${liveState}`}>{LIVE_TEXT[liveState]}</p>
      {mentioned && (
        <p className="notice">
          Someone mentioned you in a comment.{" "}
          <button type="button" onClick={() => setMentioned(false)}>
            Dismiss
          </button>
        </p>
      )}
      {loadState === "error" && (
        <p role="alert">Could not load the comments. Check your access and reload.</p>
      )}
      {actionError && <p role="alert">{actionError}</p>}
      {loadState === "ready" && threads.length === 0 && <p className="hint">No comments yet.</p>}
      <ul className="threads">
        {threads.map(({ root, replies }) => (
          <li key={root.id} className="thread">
            {renderComment(root, root)}
            {replies.length > 0 && (
              <ul className="replies">
                {replies.map((reply) => (
                  <li key={reply.id}>{renderComment(reply, root)}</li>
                ))}
              </ul>
            )}
            {replyTo === root.id && (
              <CommentForm
                label="Reply"
                submitLabel="Send reply"
                onSubmit={(body) => post(body, root.id)}
                onCancel={() => setReplyTo(null)}
              />
            )}
          </li>
        ))}
      </ul>
      <CommentForm
        label="Comment"
        submitLabel="Add comment"
        onSubmit={(body) => post(body)}
        quickReplies={COMMENTING_ROLES.includes(role) ? APPROVE : []}
      />
    </section>
  );
}
