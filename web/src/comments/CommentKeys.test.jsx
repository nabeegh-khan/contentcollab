// D51: Enter sends and Shift+Enter adds a line, edit and delete your own comment, the edited mark, Approve.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CommentsPanel from "./CommentsPanel.jsx";

const ME = { id: "aaaaaaaa-1111-4111-8111-111111111111", displayName: "Ann" };
const OTHER = "bbbbbbbb-2222-4222-8222-222222222222";
const DOC = "d-1";
const VER = "v-1";
const HINT = "Enter to send, Shift+Enter for a new line.";

function comment(id, extra = {}) {
  return {
    id,
    versionId: VER,
    authorId: OTHER,
    parentId: null,
    body: `body ${id}`,
    anchor: null,
    resolved: false,
    createdAt: "2026-12-05T15:00:00.000Z",
    updatedAt: "2026-12-05T15:00:00.000Z",
    editedAt: null,
    ...extra,
  };
}

// Routes fetch by method; `state.comments` is what the server holds. A PATCH with a body sets editedAt.
function server(state) {
  const fetchMock = vi.fn(async (url, init = {}) => {
    const method = init.method ?? "GET";
    const reply = (status, body) =>
      new Response(body === null ? null : JSON.stringify(body), {
        status,
        headers: body === null ? {} : { "Content-Type": "application/json" },
      });
    if (method === "GET") return reply(200, { items: state.comments, nextCursor: null });
    if (method === "POST") {
      const sent = JSON.parse(init.body);
      const created = comment(`new${state.comments.length}`, { authorId: ME.id, ...sent });
      state.comments = [...state.comments, created];
      return reply(201, created);
    }
    if (method === "PATCH") {
      const sent = JSON.parse(init.body);
      const id = url.split("/").pop();
      const editedAt = sent.body === undefined ? undefined : "2026-12-05T15:05:00.000Z";
      state.comments = state.comments.map((c) =>
        c.id === id ? { ...c, ...sent, ...(editedAt ? { editedAt } : {}) } : c,
      );
      return reply(
        200,
        state.comments.find((c) => c.id === id),
      );
    }
    if (method === "DELETE") {
      state.comments = state.comments.filter((c) => c.id !== url.split("/").pop());
      return reply(204, null);
    }
    return reply(404, { error: "no route" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function mount(state, role = "commenter") {
  const fetchMock = server(state);
  const live = { handlers: null };
  const connect = vi.fn((options) => {
    live.handlers = options;
    return { close: vi.fn() };
  });
  render(
    <CommentsPanel
      token="t0k"
      user={ME}
      role={role}
      documentId={DOC}
      versionId={VER}
      connect={connect}
    />,
  );
  return { fetchMock, live };
}

const calls = (fetchMock, method) =>
  fetchMock.mock.calls.filter(([, init]) => (init?.method ?? "GET") === method);

function pressEnter(box, extra = {}) {
  fireEvent.keyDown(box, { key: "Enter", code: "Enter", keyCode: 13, ...extra });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("comment box keys", () => {
  it("sends the comment on Enter and empties the box", async () => {
    const { fetchMock } = mount({ comments: [] });
    await screen.findByText("No comments yet.");
    const box = screen.getByLabelText("Comment");

    fireEvent.change(box, { target: { value: "looks good" } });
    pressEnter(box);

    expect(await screen.findByText("looks good")).toBeTruthy();
    expect(JSON.parse(calls(fetchMock, "POST")[0][1].body)).toEqual({ body: "looks good" });
    expect(box.value).toBe("");
  });

  it("does not send on Shift+Enter, so a new line can be typed", async () => {
    const { fetchMock } = mount({ comments: [] });
    await screen.findByText("No comments yet.");
    const box = screen.getByLabelText("Comment");

    fireEvent.change(box, { target: { value: "line one" } });
    pressEnter(box, { shiftKey: true });

    expect(calls(fetchMock, "POST")).toHaveLength(0);
    expect(box.value).toBe("line one");
  });

  it("does not send an Enter that belongs to an input method composition", async () => {
    const { fetchMock } = mount({ comments: [] });
    await screen.findByText("No comments yet.");
    const box = screen.getByLabelText("Comment");

    fireEvent.change(box, { target: { value: "にほんご" } });
    pressEnter(box, { isComposing: true });
    pressEnter(box, { keyCode: 229 });

    expect(calls(fetchMock, "POST")).toHaveLength(0);
  });

  it("does not send an empty or blank box on Enter", async () => {
    const { fetchMock } = mount({ comments: [] });
    await screen.findByText("No comments yet.");
    const box = screen.getByLabelText("Comment");

    pressEnter(box);
    fireEvent.change(box, { target: { value: "   \n  " } });
    pressEnter(box);

    expect(calls(fetchMock, "POST")).toHaveLength(0);
  });

  it("links each box to the hint with aria-describedby: comment, reply and edit", async () => {
    mount({ comments: [comment("c1"), comment("c2", { authorId: ME.id })] });
    await screen.findByText("body c2");
    const describedBy = (box) => document.getElementById(box.getAttribute("aria-describedby"));

    expect(describedBy(screen.getByLabelText("Comment")).textContent).toBe(HINT);
    fireEvent.click(screen.getAllByRole("button", { name: "Reply" })[0]);
    expect(describedBy(screen.getByLabelText("Reply")).textContent).toBe(HINT);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(describedBy(screen.getByLabelText("Edit comment")).textContent).toBe(HINT);
  });

  it("does not send again on a held Enter (key repeat)", async () => {
    const { fetchMock } = mount({ comments: [] });
    await screen.findByText("No comments yet.");
    const box = screen.getByLabelText("Comment");

    fireEvent.change(box, { target: { value: "once" } });
    const notPrevented = fireEvent.keyDown(box, { key: "Enter", keyCode: 13, repeat: true });

    expect(calls(fetchMock, "POST")).toHaveLength(0);
    expect(notPrevented).toBe(false); // the repeat must not type a new line either
  });

  it("shows the key hint under the comment box and the reply box", async () => {
    mount({ comments: [comment("c1")] });
    await screen.findByText("body c1");
    expect(screen.getAllByText(HINT)).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(screen.getAllByText(HINT)).toHaveLength(2);
  });

  it("sends a reply on Enter with its parentId", async () => {
    const { fetchMock } = mount({ comments: [comment("c1")] });
    await screen.findByText("body c1");

    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    const box = screen.getByLabelText("Reply");
    fireEvent.change(box, { target: { value: "agreed" } });
    pressEnter(box);

    expect(await screen.findByText("agreed")).toBeTruthy();
    expect(JSON.parse(calls(fetchMock, "POST")[0][1].body)).toEqual({
      body: "agreed",
      parentId: "c1",
    });
  });
});

describe("editing your own comment", () => {
  it("offers Edit on the user's own comments only", async () => {
    mount({ comments: [comment("c1"), comment("c2", { authorId: ME.id })] });
    await screen.findByText("body c2");

    expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(1);
  });

  it("saves the new text with PATCH { body } and marks the comment edited", async () => {
    const { fetchMock } = mount({ comments: [comment("c2", { authorId: ME.id })] });
    await screen.findByText("body c2");
    expect(screen.queryByText("(edited)")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const box = screen.getByLabelText("Edit comment");
    expect(box.value).toBe("body c2");
    fireEvent.change(box, { target: { value: "fixed typo" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("fixed typo")).toBeTruthy();
    const patch = calls(fetchMock, "PATCH")[0];
    expect(patch[0]).toBe(`/api/v1/documents/${DOC}/comments/c2`);
    expect(JSON.parse(patch[1].body)).toEqual({ body: "fixed typo" });
    expect(screen.getByText("(edited)")).toBeTruthy();
    expect(screen.queryByLabelText("Edit comment")).toBeNull();
  });

  it("saves an edit on Enter too", async () => {
    const { fetchMock } = mount({ comments: [comment("c2", { authorId: ME.id })] });
    await screen.findByText("body c2");

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const box = screen.getByLabelText("Edit comment");
    fireEvent.change(box, { target: { value: "second try" } });
    pressEnter(box);

    expect(await screen.findByText("second try")).toBeTruthy();
    expect(calls(fetchMock, "PATCH")).toHaveLength(1);
  });

  it("moves focus into the edit box with the caret at the end, and back to Edit on Cancel", async () => {
    mount({ comments: [comment("c2", { authorId: ME.id })] });
    await screen.findByText("body c2");

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const box = screen.getByLabelText("Edit comment");
    expect(document.activeElement).toBe(box);
    expect(box.selectionStart).toBe("body c2".length);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit" }));
  });

  it("returns focus to Edit after Save", async () => {
    mount({ comments: [comment("c2", { authorId: ME.id })] });
    await screen.findByText("body c2");

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Edit comment"), { target: { value: "saved" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("saved");
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit" })),
    );
  });

  it("sends nothing on Cancel and keeps the old text", async () => {
    const { fetchMock } = mount({ comments: [comment("c2", { authorId: ME.id })] });
    await screen.findByText("body c2");

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Edit comment"), { target: { value: "never sent" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByLabelText("Edit comment")).toBeNull();
    expect(screen.getByText("body c2")).toBeTruthy();
    expect(calls(fetchMock, "PATCH")).toHaveLength(0);
  });

  it("shows (edited) for a comment the API reports as edited, and not for a resolved one", async () => {
    mount({
      comments: [
        comment("c1", { editedAt: "2026-12-05T15:01:00.000Z" }),
        comment("c2", { resolved: true, updatedAt: "2026-12-05T15:09:00.000Z" }),
      ],
    });
    await screen.findByText("body c2");

    expect(screen.getAllByText("(edited)")).toHaveLength(1);
  });
});

describe("deleting your own comment", () => {
  it("asks first and sends nothing when the user cancels", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { fetchMock } = mount({ comments: [comment("c2", { authorId: ME.id })] });
    await screen.findByText("body c2");

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(ask).toHaveBeenCalledWith("Delete this comment?");
    expect(calls(fetchMock, "DELETE")).toHaveLength(0);
    expect(screen.getByText("body c2")).toBeTruthy();
  });

  it("deletes after the user confirms", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { fetchMock } = mount({ comments: [comment("c2", { authorId: ME.id })] });
    await screen.findByText("body c2");

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(screen.queryByText("body c2")).toBeNull());
    expect(calls(fetchMock, "DELETE")[0][0]).toBe(`/api/v1/documents/${DOC}/comments/c2`);
  });
});

describe("Approve", () => {
  it.each(["owner", "editor", "commenter"])(
    "posts a comment that says Approved for a %s",
    async (role) => {
      const { fetchMock } = mount({ comments: [] }, role);
      await screen.findByText("No comments yet.");

      fireEvent.click(screen.getByRole("button", { name: "Approve" }));

      expect(await screen.findByText("Approved")).toBeTruthy();
      expect(JSON.parse(calls(fetchMock, "POST")[0][1].body)).toEqual({ body: "Approved" });
    },
  );

  it.each(["viewer", null])("is not shown for role %s (null: not read yet)", async (role) => {
    mount({ comments: [] }, role);
    await screen.findByText("No comments yet.");

    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });
});

describe("live edits and deletes from another tab", () => {
  it("shows a comment edited elsewhere with its new text and the edited mark", async () => {
    const { live } = mount({ comments: [comment("c1")] });
    await screen.findByText("body c1");

    act(() =>
      live.handlers.onEvent(
        "comment:updated",
        comment("c1", { body: "changed elsewhere", editedAt: "2026-12-05T15:07:00.000Z" }),
      ),
    );

    expect(screen.getByText("changed elsewhere")).toBeTruthy();
    expect(screen.getByText("(edited)")).toBeTruthy();
  });

  it("drops a comment deleted elsewhere", async () => {
    const { live } = mount({ comments: [comment("c1"), comment("c2")] });
    await screen.findByText("body c2");

    act(() => live.handlers.onEvent("comment:deleted", { id: "c1" }));

    expect(screen.queryByText("body c1")).toBeNull();
    expect(screen.getByText("body c2")).toBeTruthy();
  });
});
