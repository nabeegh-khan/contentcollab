// The password field's Show/Hide button (D49): shows and hides the same input, never submits,
// and leaves the attributes password managers read untouched.
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AuthPage from "./AuthPage.jsx";

afterEach(() => vi.unstubAllGlobals());

function renderPage(mode) {
  const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 400 }));
  vi.stubGlobal("fetch", fetchMock);
  const view = render(<AuthPage onSignedIn={() => {}} />);
  if (mode === "register") {
    fireEvent.click(screen.getByRole("button", { name: "Need an account? Register" }));
  }
  return { ...view, fetchMock };
}

const passwordInput = () => screen.getByLabelText("Password");
const showButton = () => screen.getByRole("button", { name: "Show password" });
const hideButton = () => screen.getByRole("button", { name: "Hide password" });

describe.each(["signin", "register"])("Show/Hide password on %s", (mode) => {
  it("starts hidden, with a Show button that cannot submit the form", () => {
    renderPage(mode);

    expect(passwordInput().getAttribute("type")).toBe("password");
    const button = showButton();
    expect(button.getAttribute("type")).toBe("button");
    expect(button.textContent).toBe("Show");
    expect(button.getAttribute("aria-controls")).toBe(passwordInput().id);
    expect(passwordInput().id).not.toBe("");
  });

  it("shows the password as text, then hides it again, on the same input", () => {
    renderPage(mode);
    const input = passwordInput();
    fireEvent.change(input, { target: { value: "pass1234" } });

    fireEvent.click(showButton());
    expect(passwordInput()).toBe(input);
    expect(input.getAttribute("type")).toBe("text");
    expect(input.value).toBe("pass1234");
    expect(hideButton().textContent).toBe("Hide");

    fireEvent.click(hideButton());
    expect(passwordInput()).toBe(input);
    expect(input.getAttribute("type")).toBe("password");
    expect(input.value).toBe("pass1234");
    expect(showButton().textContent).toBe("Show");
  });

  it("keeps the caret where it was and focus on the button", () => {
    renderPage(mode);
    const input = passwordInput();
    fireEvent.change(input, { target: { value: "pass1234" } });
    input.setSelectionRange(3, 3);
    const button = showButton();
    button.focus();

    fireEvent.click(button);
    expect(passwordInput()).toBe(input);
    expect(input.selectionStart).toBe(3);
    expect(input.selectionEnd).toBe(3);
    expect(document.activeElement).toBe(hideButton());
  });

  it("sends no request when pressed", () => {
    const { container, fetchMock } = renderPage(mode);
    // Every required field filled, so a submit-type button here would submit the form
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.change(passwordInput(), { target: { value: "pass1234" } });
    if (mode === "register") {
      fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Ann" } });
    }
    const submitted = vi.fn((event) => event.preventDefault());
    container.querySelector("form").addEventListener("submit", submitted);

    fireEvent.click(showButton());
    fireEvent.click(hideButton());
    expect(submitted).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("leaves the name and autocomplete password managers read unchanged when shown", () => {
    renderPage(mode);
    const autocomplete = mode === "register" ? "new-password" : "current-password";
    const input = passwordInput();
    expect(input.getAttribute("autocomplete")).toBe(autocomplete);
    expect(input.getAttribute("name")).toBe("password");

    fireEvent.click(showButton());
    expect(input.getAttribute("autocomplete")).toBe(autocomplete);
    expect(input.getAttribute("name")).toBe("password");
    expect(input.getAttribute("spellcheck")).toBe("false");
    expect(input.getAttribute("autocapitalize")).toBe("none");
  });

  it("goes back to hidden when the form is submitted", () => {
    const { container, fetchMock } = renderPage(mode);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.change(passwordInput(), { target: { value: "pass1234" } });
    fireEvent.click(showButton());
    expect(passwordInput().getAttribute("type")).toBe("text");

    fireEvent.submit(container.querySelector("form"));
    expect(passwordInput().getAttribute("type")).toBe("password");
    expect(showButton().textContent).toBe("Show");
    expect(fetchMock).toHaveBeenCalled();
  });
});
