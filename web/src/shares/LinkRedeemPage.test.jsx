// Render tests for the page that opens a share link (D46): redeem, then go to the document; a plain message otherwise.
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import LinkRedeemPage from "./LinkRedeemPage.jsx";

const DOC = "11111111-1111-4111-8111-111111111111";
const VER = "22222222-2222-4222-8222-222222222222";
const LINK_TOKEN = "Ab3_-xYz0123456789abcdefghijklmnopqrstuvwx";

function answer(status, body) {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("LinkRedeemPage", () => {
  it("redeems the link with the sign-in and the token in the body, then replaces the address with the document's", async () => {
    const fetchMock = answer(200, { documentId: DOC, versionId: VER });
    const navigate = vi.fn();

    render(<LinkRedeemPage token="t0k" linkToken={LINK_TOKEN} navigate={navigate} />);

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(`#/documents/${DOC}/versions/${VER}`),
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/v1/links/redeem");
    expect(JSON.parse(init.body)).toEqual({ token: LINK_TOKEN });
    expect(init.headers.Authorization).toBe("Bearer t0k");
  });

  it("goes to the documents page when the document has no version yet", async () => {
    answer(200, { documentId: DOC, versionId: null });
    const navigate = vi.fn();

    render(<LinkRedeemPage token="t0k" linkToken={LINK_TOKEN} navigate={navigate} />);

    await waitFor(() => expect(navigate).toHaveBeenCalledWith("#/"));
  });

  it("says the link has expired or was revoked on a 404, with a way back", async () => {
    answer(404, { error: "Link Not Found", code: "NOT_FOUND" });
    const navigate = vi.fn();

    render(<LinkRedeemPage token="t0k" linkToken={LINK_TOKEN} navigate={navigate} />);

    expect((await screen.findByRole("alert")).textContent).toBe(
      "This link has expired or was revoked.",
    );
    expect(screen.getByRole("link", { name: "Back to documents" }).getAttribute("href")).toBe("#/");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("shows the API's message for any other failure", async () => {
    answer(503, { error: "Database unavailable", code: "UNAVAILABLE", dependency: "database" });

    render(<LinkRedeemPage token="t0k" linkToken={LINK_TOKEN} navigate={vi.fn()} />);

    expect((await screen.findByRole("alert")).textContent).toBe("Database unavailable");
  });

  it("says it is opening the link while the answer is on its way", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );

    render(<LinkRedeemPage token="t0k" linkToken={LINK_TOKEN} navigate={vi.fn()} />);

    expect(screen.getByText("Opening the shared link...")).toBeTruthy();
  });
});
