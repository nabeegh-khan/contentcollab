// Role names and their meaning (D50, docs/ROLES.md): capitalised wherever a role is shown.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ROLE_HINT, roleLabel } from "./roles.js";
import ShareForm from "./ShareForm.jsx";

describe("roleLabel", () => {
  it("capitalises each role the API sends", () => {
    expect(["owner", "editor", "commenter", "viewer"].map(roleLabel)).toEqual([
      "Owner",
      "Editor",
      "Commenter",
      "Viewer",
    ]);
  });

  it("shows an unknown role as it came, rather than nothing", () => {
    expect(roleLabel("auditor")).toBe("auditor");
  });
});

describe("ROLE_HINT", () => {
  it("states what each shareable role adds, as requireRole allows it", () => {
    expect(ROLE_HINT).toBe(
      "Viewer: open and download. Commenter: also comment and reply. Editor: also upload new versions. Only the owner can share.",
    );
  });
});

describe("ShareForm roles", () => {
  it("lists Viewer, Commenter and Editor by name, sending the lower-case value", () => {
    render(<ShareForm token="t0k" />);
    const options = [...screen.getByLabelText("Role").querySelectorAll("option")];
    expect(options.map((o) => o.textContent)).toEqual(["Viewer", "Commenter", "Editor"]);
    expect(options.map((o) => o.value)).toEqual(["viewer", "commenter", "editor"]);
  });

  it("puts the meaning line under the select and ties it to the select", () => {
    render(<ShareForm token="t0k" />);
    const select = screen.getByLabelText("Role");
    const hint = screen.getByText(ROLE_HINT);
    expect(hint.className).toContain("hint");
    expect(select.getAttribute("aria-describedby")).toBe(hint.id);
    expect(hint.id).not.toBe("");
  });
});
