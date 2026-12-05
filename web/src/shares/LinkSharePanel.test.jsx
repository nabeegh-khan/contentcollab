// Render tests for the "Share by link" card (D46): owners only, create with role and expiry, copy, list, revoke.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import LinkSharePanel from "./LinkSharePanel.jsx";

const DOC = "11111111-1111-4111-8111-111111111111";
const LINK_TOKEN = "Ab3_-xYz0123456789abcdefghijklmnopqrstuvwx";
const LATER = new Date(Date.now() + 3_600_000).toISOString();
const DAY_MS = 86_400_000;
const SLACK_MS = 60_000;

function json(status, body) {
  return body === undefined
    ? new Response(null, { status })
    : new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
}

// Answers by method and path; `links` is the list the shares route returns
function stubApi({ role = "owner", links = [], create, revoke } = {}) {
  const fetchMock = vi.fn(async (url, init = {}) => {
    const method = init.method ?? "GET";
    if (method === "GET" && url === `/api/v1/documents/${DOC}`) return json(200, { id: DOC, role });
    if (method === "GET" && url.startsWith(`/api/v1/documents/${DOC}/shares`))
      return json(200, { items: links, nextCursor: null });
    if (method === "POST") return create ? create() : json(201, {});
    if (method === "DELETE") return revoke ? revoke() : json(204);
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function calls(fetchMock, method) {
  return fetchMock.mock.calls.filter(([, init = {}]) => (init.method ?? "GET") === method);
}

describe("LinkSharePanel", () => {
  it("shows nothing to someone who is not the owner", async () => {
    const fetchMock = stubApi({ role: "editor" });

    const { container } = render(<LinkSharePanel token="t0k" documentId={DOC} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.textContent).toBe("");
    expect(calls(fetchMock, "GET").some(([u]) => u.includes("/shares"))).toBe(false);
  });

  it("offers viewer and commenter, and an expiry of 1 hour, 1 day or 7 days", async () => {
    stubApi();

    render(<LinkSharePanel token="t0k" documentId={DOC} />);

    const role = await screen.findByLabelText("Role for the link");
    expect([...role.querySelectorAll("option")].map((o) => o.value)).toEqual([
      "viewer",
      "commenter",
    ]);
    expect([...role.querySelectorAll("option")].map((o) => o.textContent)).toEqual([
      "Viewer",
      "Commenter",
    ]);
    const expiry = screen.getByLabelText("Link expires after");
    expect([...expiry.querySelectorAll("option")].map((o) => o.textContent)).toEqual([
      "1 hour",
      "1 day",
      "7 days",
    ]);
  });

  it("creates a link with the chosen role and an expiry in the future, and shows its address", async () => {
    const fetchMock = stubApi({
      create: () =>
        json(201, { id: "s1", linkToken: LINK_TOKEN, role: "commenter", expiresAt: LATER }),
    });
    render(<LinkSharePanel token="t0k" documentId={DOC} />);

    fireEvent.change(await screen.findByLabelText("Role for the link"), {
      target: { value: "commenter" },
    });
    fireEvent.change(screen.getByLabelText("Link expires after"), { target: { value: "86400" } });
    const before = Date.now();
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));

    const address = await screen.findByLabelText("Link address");
    expect(address.value).toBe(
      `${window.location.origin}${window.location.pathname}#/link/${LINK_TOKEN}`,
    );
    const [url, init] = calls(fetchMock, "POST")[0];
    expect(url).toBe(`/api/v1/documents/${DOC}/shares`);
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ link: true, role: "commenter" });
    const expires = Date.parse(body.expiresAt);
    expect(expires).toBeGreaterThanOrEqual(before + DAY_MS);
    expect(expires).toBeLessThan(before + DAY_MS + SLACK_MS);
  });

  it("copies the address and says so", async () => {
    stubApi({ create: () => json(201, { id: "s1", linkToken: LINK_TOKEN, expiresAt: LATER }) });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<LinkSharePanel token="t0k" documentId={DOC} />);
    fireEvent.click(await screen.findByRole("button", { name: "Create link" }));

    fireEvent.click(await screen.findByRole("button", { name: "Copy" }));

    expect(await screen.findByText("Copied.")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(screen.getByLabelText("Link address").value);
  });

  it("says when the browser refuses the copy, so it can be copied by hand", async () => {
    stubApi({ create: () => json(201, { id: "s1", linkToken: LINK_TOKEN, expiresAt: LATER }) });
    const writeText = vi.fn().mockRejectedValue(new DOMException("no", "NotAllowedError"));
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<LinkSharePanel token="t0k" documentId={DOC} />);
    fireEvent.click(await screen.findByRole("button", { name: "Create link" }));

    fireEvent.click(await screen.findByRole("button", { name: "Copy" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "The browser did not allow the copy. Select the address and copy it.",
    );
    expect(screen.queryByText("Copied.")).toBeNull();
  });

  it("lists the live links and revokes one", async () => {
    const fetchMock = stubApi({
      links: [{ id: "s9", linkToken: LINK_TOKEN, role: "viewer", expiresAt: LATER }],
    });
    render(<LinkSharePanel token="t0k" documentId={DOC} />);

    fireEvent.click(await screen.findByRole("button", { name: "Revoke Viewer link" }));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Revoke Viewer link" })).toBeNull(),
    );
    const [url] = calls(fetchMock, "DELETE")[0];
    expect(url).toBe(`/api/v1/documents/${DOC}/shares/s9`);
  });

  it("stops showing the address of a link once it is revoked", async () => {
    const created = { id: "s1", linkToken: LINK_TOKEN, role: "viewer", expiresAt: LATER };
    let listed = [];
    const fetchMock = vi.fn(async (url, init = {}) => {
      const method = init.method ?? "GET";
      if (method === "GET" && url === `/api/v1/documents/${DOC}`)
        return json(200, { id: DOC, role: "owner" });
      if (method === "GET") return json(200, { items: listed, nextCursor: null });
      if (method === "POST") {
        listed = [created];
        return json(201, created);
      }
      listed = [];
      return json(204);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<LinkSharePanel token="t0k" documentId={DOC} />);
    fireEvent.click(await screen.findByRole("button", { name: "Create link" }));
    await screen.findByLabelText("Link address");

    fireEvent.click(await screen.findByRole("button", { name: "Revoke Viewer link" }));

    await waitFor(() => expect(screen.queryByLabelText("Link address")).toBeNull());
  });

  it("shows the API's refusal when a link cannot be created", async () => {
    stubApi({ create: () => json(403, { error: "Forbidden", code: "FORBIDDEN" }) });
    render(<LinkSharePanel token="t0k" documentId={DOC} />);

    fireEvent.click(await screen.findByRole("button", { name: "Create link" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Only the owner of a document can share it.",
    );
  });
});
