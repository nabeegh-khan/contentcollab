// The PostgreSQL card of the Operations page (D41): every value as text, "measuring" before a rate exists.
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import DatabaseCard from "./DatabaseCard.jsx";

const card = (over = {}) => ({
  connections: { active: 2, idle: 5, idleInTransaction: 1, other: 0, total: 8, max: 100 },
  commitsPerMinute: 42.5,
  rollbacksPerMinute: 0,
  sizeBytes: 9_437_184,
  longestQuerySeconds: 1.25,
  ...over,
});

const snapshot = (database, over = {}) => ({
  database,
  errors: {},
  storage: { claim: { capacity: "5Gi" }, diskUsedPercent: null },
  ...over,
});

const region = () => within(screen.getByRole("region", { name: "PostgreSQL" }));

describe("DatabaseCard", () => {
  it("shows the connections by state against the limit", () => {
    render(<DatabaseCard data={snapshot(card())} />);
    expect(
      region().getByText("Connections: 8 of 100 (2 active, 5 idle, 1 idle in transaction)"),
    ).toBeTruthy();
  });

  it("names the other connections when there are any, so the parts add up", () => {
    const connections = { active: 2, idle: 5, idleInTransaction: 1, other: 2, total: 10, max: 100 };
    render(<DatabaseCard data={snapshot(card({ connections }))} />);
    expect(
      region().getByText(
        "Connections: 10 of 100 (2 active, 5 idle, 1 idle in transaction, 2 other)",
      ),
    ).toBeTruthy();
  });

  it("shows commits and rollbacks per minute", () => {
    render(<DatabaseCard data={snapshot(card())} />);
    expect(region().getByText("Commits: 42.5 a minute")).toBeTruthy();
    expect(region().getByText("Rollbacks: 0 a minute")).toBeTruthy();
  });

  it("says measuring before a rate exists", () => {
    render(
      <DatabaseCard data={snapshot(card({ commitsPerMinute: null, rollbacksPerMinute: null }))} />,
    );
    expect(region().getByText("Commits: measuring")).toBeTruthy();
    expect(region().getByText("Rollbacks: measuring")).toBeTruthy();
  });

  it("shows the size and the longest running statement", () => {
    render(<DatabaseCard data={snapshot(card())} />);
    expect(region().getByText("Database size: 9.0 MB")).toBeTruthy();
    expect(region().getByText("Longest running statement: 1.3 s")).toBeTruthy();
  });

  it("says when no statement is running", () => {
    render(<DatabaseCard data={snapshot(card({ longestQuerySeconds: null }))} />);
    expect(region().getByText("Longest running statement: no statement running")).toBeTruthy();
  });

  it("shows the volume line, measured or not", () => {
    const { unmount } = render(<DatabaseCard data={snapshot(card())} />);
    expect(region().getByText("Volume: 5Gi claim, used share not measured")).toBeTruthy();
    unmount();
    render(
      <DatabaseCard
        data={snapshot(card(), { storage: { claim: { capacity: "5Gi" }, diskUsedPercent: 37.6 } })}
      />,
    );
    expect(region().getByText("Volume: 5Gi claim, 38% used")).toBeTruthy();
  });

  it("says not available, with the API's reason, when the read failed", () => {
    render(<DatabaseCard data={snapshot(null, { errors: { database: "unavailable" } })} />);
    expect(region().getByRole("status").textContent).toBe("Not available: unavailable");
  });

  it("says not available where the snapshot has no database card", () => {
    render(<DatabaseCard data={{ errors: {}, storage: {} }} />);
    expect(region().getByRole("status").textContent).toBe("Not available: no data");
  });
});
