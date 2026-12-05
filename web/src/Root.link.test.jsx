// The root with a share link address (D46): sign in first when needed, then the link is redeemed.
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import Root from "./Root.jsx";
import { saveToken } from "./session.js";

const ANN = { id: "u1", email: "a@b.co", displayName: "Ann" };
const LINK_TOKEN = "Ab3_-xYz0123456789abcdefghijklmnopqrstuvwx";

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Answers by path; any other path is a page the redeem led to and gets an empty list
function stubFetch(routes) {
  const fetchMock = vi.fn(async (url) => {
    const answer = routes[url];
    return answer ? answer() : json(200, { items: [], nextCursor: null });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("Root with a share link address", () => {
  it("asks a signed-out visitor to sign in first, and keeps the link in the address", () => {
    stubFetch({ "/health": () => json(200, { status: "ok" }) });
    window.location.hash = `#/link/${LINK_TOKEN}`;

    render(<Root />);

    expect(screen.getByText("Sign in, and the shared link opens right after.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeTruthy();
    expect(window.location.hash).toBe(`#/link/${LINK_TOKEN}`);
  });

  it("redeems the link once the stored sign-in is accepted", async () => {
    saveToken("t0k");
    window.location.hash = `#/link/${LINK_TOKEN}`;
    const fetchMock = stubFetch({
      "/health": () => json(200, { status: "ok" }),
      "/api/v1/auth/me": () => json(200, ANN),
      "/api/v1/links/redeem": () => json(404, { error: "Link Not Found", code: "NOT_FOUND" }),
    });

    render(<Root />);

    expect((await screen.findByRole("alert")).textContent).toBe(
      "This link has expired or was revoked.",
    );
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => u === "/api/v1/links/redeem")).toBe(true),
    );
  });
});
