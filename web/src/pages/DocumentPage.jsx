// Document view (D28): the document's versions (list, upload, download) and one version's comments, live.
import { useCallback, useEffect, useState } from "react";
import { getDocument } from "../api/documents.js";
import CommentsPanel from "../comments/CommentsPanel.jsx";
import VersionsPanel from "../versions/VersionsPanel.jsx";
import VersionViewer from "../versions/VersionViewer.jsx";

// The heading is the document's title once it is read; "Document" while it loads or when it cannot be read
// (a heading is not worth an error banner). The title is text, never markup (SEC-7).
export default function DocumentPage({ token, user, documentId, versionId, connect }) {
  const [versionsRefreshKey, setVersionsRefreshKey] = useState(0);
  const [title, setTitle] = useState(null);
  const [role, setRole] = useState(null); // the caller's role, for the comments' Approve (D51)

  const handleVersionCreated = useCallback(() => {
    setVersionsRefreshKey((key) => key + 1);
  }, []);

  useEffect(() => {
    let alive = true;
    setTitle(null);
    setRole(null);
    getDocument(token, documentId)
      .then((doc) => {
        if (!alive) return;
        if (typeof doc?.title === "string" && doc.title.trim()) setTitle(doc.title);
        if (typeof doc?.role === "string") setRole(doc.role);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [token, documentId]);
  return (
    <>
      <section className="card wide">
        <p>
          <a href="#/">Back to documents</a>
        </p>
        <h2>{title ?? "Document"}</h2>
        <VersionsPanel
          token={token}
          documentId={documentId}
          versionId={versionId}
          refreshKey={versionsRefreshKey}
        />
        {versionId ? (
          <VersionViewer token={token} documentId={documentId} versionId={versionId} />
        ) : null}
      </section>
      <CommentsPanel
        token={token}
        user={user}
        role={role}
        documentId={documentId}
        versionId={versionId}
        connect={connect}
        onVersionCreated={handleVersionCreated}
      />
    </>
  );
}
