// The app shell: sign-in gate, the signed-in pages, and the footer status dot.
import { useEffect, useState } from "react";
import App from "./App.jsx";
import { me } from "./api/auth.js";
import { ApiError } from "./api/client.js";
import AuthPage from "./pages/AuthPage.jsx";
import DocumentPage from "./pages/DocumentPage.jsx";
import DocumentsPage from "./pages/DocumentsPage.jsx";
import OpsPage from "./ops/OpsPage.jsx";
import { useOperator } from "./ops/useOperator.js";
import LinkRedeemPage from "./shares/LinkRedeemPage.jsx";
import LinkSharePanel from "./shares/LinkSharePanel.jsx";
import { clearToken, loadToken, saveToken } from "./session.js";
import { ToastProvider } from "./toasts/ToastProvider.jsx";
import { useRoute } from "./useRoute.js";
import "./app.css";

const SIGNED_OUT = { status: "signedOut", user: null, token: null };

function useSession() {
  const [session, setSession] = useState(() => {
    const stored = loadToken();
    return stored ? { status: "checking", user: null, token: stored } : SIGNED_OUT;
  });

  // A stored token is only trusted once /auth/me accepts it; a 401 drops it,
  // any other failure keeps it for the next load and shows sign-in
  useEffect(() => {
    const token = loadToken();
    if (!token) return undefined;
    let ignore = false;
    me(token)
      .then((user) => {
        if (!ignore) setSession({ status: "signedIn", user, token });
      })
      .catch((error) => {
        if (ignore) return;
        if (error instanceof ApiError && error.status === 401) clearToken();
        setSession(SIGNED_OUT);
      });
    return () => {
      ignore = true;
    };
  }, []);

  function signIn({ token, user }) {
    saveToken(token);
    setSession({ status: "signedIn", user, token });
  }

  function signOut() {
    clearToken();
    setSession(SIGNED_OUT);
  }

  return { session, signIn, signOut };
}

function SignedInPage({ route, token, user }) {
  // key: a new token starts a clean page, with no refusal or data of the old one
  if (route.name === "ops") return <OpsPage key={token} token={token} />;
  if (route.name === "link")
    return <LinkRedeemPage key={route.token} token={token} linkToken={route.token} />;
  if (route.name === "version") {
    // The link card (D46) sits beside the document page, which stays as its authors left it
    return (
      <>
        <DocumentPage
          key={route.versionId}
          token={token}
          user={user}
          documentId={route.documentId}
          versionId={route.versionId}
        />
        <LinkSharePanel
          key={`links-${route.documentId}`}
          token={token}
          documentId={route.documentId}
        />
      </>
    );
  }
  return <DocumentsPage key={token} token={token} />;
}

export default function Root() {
  const { session, signIn, signOut } = useSession();
  const route = useRoute();
  const operator = useOperator(session.status === "signedIn" ? session.token : null);

  return (
    <ToastProvider>
      <div className="shell">
        <header className="bar">
          <a className="brand" href="#/">
            ContentCollab
          </a>
          {session.status === "signedIn" && (
            <span className="who">
              <nav aria-label="Pages">
                <a href="#/">Documents</a>
                {operator && <a href="#/ops">Operations</a>}
              </nav>
              <span>Signed in as {session.user.displayName}</span>
              <button type="button" onClick={signOut}>
                Sign out
              </button>
            </span>
          )}
        </header>
        <main>
          {session.status === "checking" && <p>Checking your sign-in...</p>}
          {session.status === "signedOut" && route.name === "link" && (
            <p className="card">Sign in, and the shared link opens right after.</p>
          )}
          {session.status === "signedOut" && <AuthPage onSignedIn={signIn} />}
          {session.status === "signedIn" && (
            <SignedInPage route={route} token={session.token} user={session.user} />
          )}
        </main>
        <footer className="bar">
          <App />
        </footer>
      </div>
    </ToastProvider>
  );
}
