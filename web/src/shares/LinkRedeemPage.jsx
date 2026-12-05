// Opens a share link (ARCHITECTURE D46): redeems it for the signed-in user, then replaces the address
// with the document's, so the token does not stay in the history entry.
import { useEffect, useState } from "react";
import { ApiError } from "../api/client.js";
import { redeemLink } from "../api/links.js";
import { documentHash } from "../route.js";

const HTTP_NOT_FOUND = 404;
export const LINK_GONE = "This link has expired or was revoked.";

function replaceAddress(hash) {
  window.location.replace(hash);
}

function messageFor(error) {
  if (error instanceof ApiError) {
    return error.status === HTTP_NOT_FOUND ? LINK_GONE : error.message;
  }
  return "Something went wrong. Try again.";
}

// `navigate` replaces the current address; tests pass their own
export default function LinkRedeemPage({ token, linkToken, navigate = replaceAddress }) {
  const [problem, setProblem] = useState(null);

  useEffect(() => {
    let alive = true;
    redeemLink(token, linkToken)
      .then(({ documentId, versionId }) => {
        if (alive) navigate(versionId ? documentHash(documentId, versionId) : "#/");
      })
      .catch((error) => {
        if (alive) setProblem(messageFor(error));
      });
    return () => {
      alive = false;
    };
  }, [token, linkToken, navigate]);

  return (
    <section className="card">
      <h2>Shared link</h2>
      {problem ? (
        <>
          <p role="alert">{problem}</p>
          <p>
            <a href="#/">Back to documents</a>
          </p>
        </>
      ) : (
        <p>Opening the shared link...</p>
      )}
    </section>
  );
}
