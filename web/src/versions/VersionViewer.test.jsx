// Tests for the version viewer (#49): the file is fetched with the Bearer token and shown as a PDF or an image.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import VersionViewer from "./VersionViewer.jsx";

const DOC = "d-1";
const VER = "v-2";

function file(type, status = 200) {
  return new Response("BYTES", { status, headers: { "Content-Type": type } });
}

function setup(response) {
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetchMock);
  const revoke = vi.fn();
  URL.createObjectURL = vi.fn().mockReturnValue("blob:preview-1");
  URL.revokeObjectURL = revoke;
  return { fetchMock, revoke };
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(cleanup);

// A response the test releases by hand, to put an answer after an unmount or a version change
function deferred() {
  let release;
  const promise = new Promise((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

describe("VersionViewer races and states", () => {
  it("makes no blob URL for an answer that arrives after it unmounted", async () => {
    const late = deferred();
    const { fetchMock } = setup(file("application/pdf"));
    fetchMock.mockReturnValue(late.promise);

    const { unmount } = render(<VersionViewer token="t0k" documentId={DOC} versionId={VER} />);
    unmount();
    late.release(file("application/pdf"));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("ignores the old version's answer when it arrives after the version changed", async () => {
    const first = deferred();
    const { fetchMock } = setup(file("application/pdf"));
    fetchMock.mockReturnValueOnce(first.promise).mockResolvedValue(file("image/png"));
    URL.createObjectURL = vi.fn().mockReturnValue("blob:new");

    const { rerender } = render(<VersionViewer token="t0k" documentId={DOC} versionId={VER} />);
    rerender(<VersionViewer token="t0k" documentId={DOC} versionId="v-3" />);
    expect((await screen.findByAltText("Document preview")).getAttribute("src")).toBe("blob:new");
    first.release(file("application/pdf"));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.queryByTitle("Document preview")).toBeNull();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });

  it("announces the loading state as a status", () => {
    const { fetchMock } = setup(file("application/pdf"));
    fetchMock.mockReturnValue(new Promise(() => {}));

    render(<VersionViewer token="t0k" documentId={DOC} versionId={VER} />);

    expect(screen.getByRole("status").textContent).toMatch(/Loading the preview/);
  });

  it("still shows a PDF when the type carries a parameter", async () => {
    setup(file("application/pdf; charset=binary"));

    render(<VersionViewer token="t0k" documentId={DOC} versionId={VER} />);

    expect(await screen.findByTitle("Document preview")).toBeTruthy();
  });
});

describe("VersionViewer", () => {
  it("fetches the content with the Bearer token and shows a PDF in an iframe from a blob URL", async () => {
    const { fetchMock } = setup(file("application/pdf"));

    render(<VersionViewer token="t0k" documentId={DOC} versionId={VER} />);

    const frame = await screen.findByTitle("Document preview");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("src")).toBe("blob:preview-1");
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/v1/documents/${DOC}/versions/${VER}/content`);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer t0k");
  });

  it("shows an image in an img with an alt text", async () => {
    setup(file("image/png"));

    render(<VersionViewer token="t0k" documentId={DOC} versionId={VER} />);

    const img = await screen.findByAltText("Document preview");
    expect(img.tagName).toBe("IMG");
    expect(img.getAttribute("src")).toBe("blob:preview-1");
  });

  it("says there is no preview for another type, and makes no blob URL for it", async () => {
    setup(file("text/html"));

    render(<VersionViewer token="t0k" documentId={DOC} versionId={VER} />);

    expect(await screen.findByText(/No preview for this file type/)).toBeTruthy();
    expect(screen.queryByTitle("Document preview")).toBeNull();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("shows an alert when the file cannot be read", async () => {
    setup(new Response(JSON.stringify({ error: "Forbidden", code: "FORBIDDEN" }), { status: 403 }));

    render(<VersionViewer token="t0k" documentId={DOC} versionId={VER} />);

    expect((await screen.findByRole("alert")).textContent).toMatch(/Could not load the preview/);
  });

  it("revokes the blob URL when it unmounts", async () => {
    const { revoke } = setup(file("application/pdf"));

    const { unmount } = render(<VersionViewer token="t0k" documentId={DOC} versionId={VER} />);
    await screen.findByTitle("Document preview");
    unmount();

    expect(revoke).toHaveBeenCalledWith("blob:preview-1");
  });

  it("loads again, and revokes the old URL, when the version changes", async () => {
    const { fetchMock, revoke } = setup(file("application/pdf"));
    const { rerender } = render(<VersionViewer token="t0k" documentId={DOC} versionId={VER} />);
    await screen.findByTitle("Document preview");

    fetchMock.mockResolvedValue(file("application/pdf"));
    rerender(<VersionViewer token="t0k" documentId={DOC} versionId="v-3" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1][0]).toBe(`/api/v1/documents/${DOC}/versions/v-3/content`);
    expect(revoke).toHaveBeenCalledWith("blob:preview-1");
  });
});
