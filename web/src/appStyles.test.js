// Checks on app.css for the demo polish of 24 Nov: jsdom does not apply a stylesheet, so the rules are read as text.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Comments are dropped, so a rule's selector is only its selector
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "app.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

// The declarations of the last rule whose selector list contains `selector`
function declarationsOf(selector) {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, list]) =>
    list
      .split(",")
      .map((s) => s.trim())
      .includes(selector),
  );
  expect(rules.length, `no rule for ${selector}`).toBeGreaterThan(0);
  return Object.fromEntries(
    rules
      .flatMap(([, , body]) => body.split(";"))
      .map((d) => d.split(/:(.*)/s).map((x) => x?.trim()))
      .filter(([name, value]) => name && value),
  );
}

describe("app.css", () => {
  it("styles a select like the text inputs: one shared rule, same height, border, padding, font and width", () => {
    const input = declarationsOf(".field input");
    const select = declarationsOf(".field select");
    for (const name of [
      "width",
      "min-height",
      "padding",
      "border",
      "border-radius",
      "font-size",
      "background",
      "color",
    ]) {
      expect(select[name], name).toBe(input[name]);
    }
  });

  it("keeps the headline numbers at one card-heading size, not 48 px", () => {
    const size = Number.parseInt(declarationsOf(".ops-big")["font-size"], 10);
    expect(size).toBeGreaterThanOrEqual(24);
    expect(size).toBeLessThanOrEqual(32);
    expect(css).not.toMatch(/\.ops-big[^}]*font-size:\s*48px/);
  });

  it("does not put a scroll box on every list of an operations card", () => {
    expect(() => declarationsOf(".ops-card ul")).toThrow(/no rule/);
  });

  it("shows a success message as a visible status line, not small grey text", () => {
    const success = declarationsOf(".success");
    expect(success["border"] ?? success["border-left"]).toBeTruthy();
    expect(success["font-weight"]).toBe("600");
    expect(success["font-size"] ?? "1rem").not.toMatch(/0\.[0-8]/);
  });

  it("lets the Workloads table scroll on a narrow screen and aligns its cells to the top of a wrapped sentence (D44)", () => {
    expect(declarationsOf(".ops-workloads")["overflow-x"]).toBe("auto");
    expect(declarationsOf(".ops-workloads td")["vertical-align"]).toBe("top");
  });

  // D50: one body size, one small size, one heading scale, consistent gaps
  it("uses one small-text size for hints, small text and comment meta", () => {
    for (const selector of [".hint", ".card small", ".comment-meta"]) {
      expect(declarationsOf(selector)["font-size"], selector).toBe("0.9rem");
    }
  });

  it("keeps comment bodies at the body size", () => {
    expect(declarationsOf(".comment-body")["font-size"]).toBe("1rem");
  });

  it("steps the card headings down: h1 1.8rem, h2 1.5rem, h3 1.25rem", () => {
    expect(declarationsOf(".card h1")["font-size"]).toBe("1.8rem");
    expect(declarationsOf(".card h2")["font-size"]).toBe("1.5rem");
    expect(declarationsOf(".card h3")["font-size"]).toBe("1.25rem");
  });

  it("leaves space below a primary button before the next line", () => {
    expect(declarationsOf("button.primary")["margin-bottom"]).toBe("1rem");
  });

  it("spaces the header links and the signed-in line with one gap", () => {
    expect(declarationsOf(".who")["gap"]).toBe("1.5rem");
    expect(declarationsOf(".who nav")["gap"]).toBe("1.5rem");
    expect(declarationsOf(".who nav")["display"]).toBe("flex");
  });

  it("defines .hint and button.primary once each, so a later rule cannot override part of them", () => {
    for (const selector of [".hint", "button.primary"]) {
      const count = [...css.matchAll(/([^{}]+)\{/g)].filter(([, list]) =>
        list
          .split(",")
          .map((s) => s.trim())
          .includes(selector),
      ).length;
      expect(count, selector).toBe(1);
    }
  });

  it("ties the role meaning line to its field by a modifier, not a negative margin", () => {
    expect(declarationsOf(".field.with-hint")["margin-bottom"]).toBe("0.25rem");
    expect(declarationsOf(".role-hint")["margin"]).toBe("0 0 1rem");
  });
});
