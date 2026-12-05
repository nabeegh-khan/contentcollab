// Tests for the link calls (D46): create, list and revoke as the owner, and redeem as the person who opened it.
import { describe, expect, it, vi } from "vitest";
import { createLink, listLinks, redeemLink, revokeLink } from "./links.js";

const DOC = "11111111-1111-4111-8111-111111111111";
const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const HOUR_SECONDS = 3600;

function answer(status, body) {
  const fetchMock = vi.fn().mockResolvedValue(
    body === undefined
      ? new Response(null, { status })
      : new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("createLink", () => {
  it("asks for a link share with the role and an expiry the given seconds from now", async () => {
    const fetchMock = answer(201, { id: "s1", linkToken: "tok" });

    await createLink("t0k", DOC, { role: "viewer", seconds: HOUR_SECONDS, now: NOW });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`/api/v1/documents/${DOC}/shares`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      link: true,
      role: "viewer",
      expiresAt: "2026-12-05T13:00:00.000Z",
    });
    expect(init.headers.Authorization).toBe("Bearer t0k");
  });
});

describe("listLinks", () => {
  it("keeps only link shares that have not expired", async () => {
    answer(200, {
      items: [
        { id: "a", linkToken: "live", expiresAt: "2026-12-05T13:00:00.000Z" },
        { id: "b", linkToken: "old", expiresAt: "2026-12-05T11:00:00.000Z" },
        { id: "c", linkToken: null, userId: "u2", expiresAt: null },
        { id: "d", linkToken: "forever", expiresAt: null },
      ],
      nextCursor: null,
    });

    const links = await listLinks("t0k", DOC, { now: NOW });

    expect(links.map((l) => l.id)).toEqual(["a", "d"]);
  });

  it("asks for the largest page the API allows", async () => {
    const fetchMock = answer(200, { items: [], nextCursor: null });

    await listLinks("t0k", DOC, { now: NOW });

    expect(fetchMock.mock.calls[0][0]).toBe(`/api/v1/documents/${DOC}/shares?limit=100`);
  });
});

describe("listLinks paging", () => {
  it("follows nextCursor so links past the first page can still be revoked", async () => {
    const pages = [
      { items: [{ id: "a", linkToken: "one", expiresAt: null }], nextCursor: "c2" },
      { items: [{ id: "b", linkToken: "two", expiresAt: null }], nextCursor: null },
    ];
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify(pages.shift()), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const links = await listLinks("t0k", DOC, { now: NOW });

    expect(links.map((l) => l.id)).toEqual(["a", "b"]);
    expect(fetchMock.mock.calls[1][0]).toBe(`/api/v1/documents/${DOC}/shares?limit=100&cursor=c2`);
  });
});

describe("revokeLink", () => {
  it("deletes the link share", async () => {
    const fetchMock = answer(204);

    await revokeLink("t0k", DOC, "s1");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`/api/v1/documents/${DOC}/shares/s1`);
    expect(init.method).toBe("DELETE");
  });
});

describe("redeemLink", () => {
  it("sends the link token in the body, never in the address", async () => {
    const fetchMock = answer(200, { documentId: DOC, versionId: null });

    const result = await redeemLink("t0k", "link-token-value");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/v1/links/redeem");
    expect(url).not.toContain("link-token-value");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ token: "link-token-value" });
    expect(init.headers.Authorization).toBe("Bearer t0k");
    expect(result).toEqual({ documentId: DOC, versionId: null });
  });
});
