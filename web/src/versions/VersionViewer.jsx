// Shows one version's file in the page (#49): a PDF in an iframe, an image in an img, from a blob URL.
// The bytes come from downloadVersion (Bearer token); the type is the one the API sent, not the file name.
import { useEffect, useState } from "react";
import { downloadVersion } from "../api/versions.js";

function previewKind(type) {
  const base = type.split(";")[0].trim().toLowerCase(); // the type without parameters such as charset
  if (base === "application/pdf") return "pdf";
  if (base.startsWith("image/")) return "image";
  return "none";
}

export default function VersionViewer({ token, documentId, versionId }) {
  const [state, setState] = useState({ status: "loading", kind: "none", url: null });

  useEffect(() => {
    let alive = true;
    let objectUrl = null;
    setState({ status: "loading", kind: "none", url: null });
    downloadVersion(token, documentId, versionId)
      .then((blob) => {
        if (!alive) return;
        const kind = previewKind(blob.type || "");
        if (kind !== "none") objectUrl = URL.createObjectURL(blob);
        setState({ status: "ready", kind, url: objectUrl });
      })
      .catch(() => {
        if (alive) setState({ status: "error", kind: "none", url: null });
      });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [token, documentId, versionId]);

  if (state.status === "loading") return <p role="status">Loading the preview...</p>;
  if (state.status === "error") {
    return <p role="alert">Could not load the preview. Check your access and try again.</p>;
  }
  if (state.kind === "pdf") {
    return (
      <iframe
        className="version-preview"
        title="Document preview"
        src={state.url}
        width="100%"
        height="600"
      />
    );
  }
  if (state.kind === "image") {
    return <img className="version-preview" alt="Document preview" src={state.url} width="100%" />;
  }
  return <p>No preview for this file type. Use Download in the version list.</p>;
}
