// Tests for the header (D50): the brand links home, and Operations shows only for an operator.
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Root from "./Root.jsx";
import { clearToken, saveToken } from "./session.js";

const ANN = { id: "u1", email: "a@b.co", displayName: "Ann" };

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Answers by path; an unknown path is a failed request, as a network error would be
function routeFetch(routes) {
  const fetchMock = vi.fn(async (url) => {
    const answer = routes[url];
    if (!answer) throw new Error(`unexpected fetch ${url}`);
    return answer();
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const signedIn = (access) => ({
  "/health": () => json(200, { status: "ok" }),
  "/api/v1/auth/me": () => json(200, ANN),
  "/api/v1/documents?limit=20": () => json(200, { items: [], nextCursor: null }),
  "/api/v1/ops/access": access,
});

afterEach(() => {
  clearToken();
  window.location.hash = "";
});

describe("Root header", () => {
  it("links the ContentCollab brand to the documents home, signed in or not", async () => {
    routeFetch({ "/health": () => json(200, { status: "ok" }) });
    render(<Root />);
    expect(screen.getByRole("link", { name: "ContentCollab" }).getAttribute("href")).toBe("#/");
  });

  it("shows Operations to an operator, asking /ops/access with the token", async () => {
    saveToken("t0k");
    const fetchMock = routeFetch(signedIn(() => json(200, { operator: true })));
    render(<Root />);

    const link = await screen.findByRole("link", { name: "Operations" });
    expect(link.getAttribute("href")).toBe("#/ops");
    const call = fetchMock.mock.calls.find(([url]) => url === "/api/v1/ops/access");
    expect(call[1].headers.Authorization).toBe("Bearer t0k");
  });

  it("hides Operations from a user the API refuses, and keeps Documents", async () => {
    saveToken("t0k");
    const fetchMock = routeFetch(
      signedIn(() => json(403, { error: "Forbidden", code: "FORBIDDEN" })),
    );
    render(<Root />);

    expect(await screen.findByRole("link", { name: "Documents" })).toBeTruthy();
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => url === "/api/v1/ops/access")).toBe(true),
    );
    expect(screen.queryByRole("link", { name: "Operations" })).toBeNull();
  });

  it("hides Operations when the access check fails, rather than guessing", async () => {
    saveToken("t0k");
    routeFetch(
      signedIn(() => {
        throw new Error("offline");
      }),
    );
    render(<Root />);

    expect(await screen.findByText("Signed in as Ann")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Operations" })).toBeNull();
  });
});
