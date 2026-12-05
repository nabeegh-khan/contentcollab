// The Workloads card of the Operations page (D44): a plain table, one row per part, "not available" when unread.
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import WorkloadsCard from "./WorkloadsCard.jsx";

const data = (over = {}) => ({
  generatedAt: "2026-12-01T20:00:00.000Z",
  errors: {},
  workloads: [
    { component: "api", desired: 2, ready: 2 },
    { component: "web", desired: 2, ready: 2 },
    { component: "worker", desired: 1, ready: 1 },
    { component: "postgres", desired: 1, ready: 1 },
    { component: "redis", desired: 1, ready: 1 },
    { component: "gateway", desired: 1, ready: 1 },
  ],
  hpa: { minReplicas: 2, maxReplicas: 5, cpuPercent: 12, cpuTargetPercent: 70 },
  storage: {
    claim: { capacity: "5Gi" },
    backup: {
      schedule: "0 3 * * *",
      timeZone: "America/Toronto",
      lastSucceededAt: "2026-12-01T08:00:13Z",
      lastRun: { name: "db-backup-1", result: "Succeeded", finishedAt: "2026-12-01T08:00:13Z" },
    },
  },
  ...over,
});

const region = () => within(screen.getByRole("region", { name: "Kubernetes workloads" }));

describe("WorkloadsCard", () => {
  it("has the four columns and one row per part", () => {
    render(<WorkloadsCard data={data()} />);
    const headers = region()
      .getAllByRole("columnheader")
      .map((h) => h.textContent);
    expect(headers).toEqual(["Part", "Kind", "Ready", "What it means"]);
    const rows = region().getAllByRole("row");
    expect(rows).toHaveLength(8);
    const parts = rows.slice(1).map((r) => within(r).getByRole("rowheader").textContent);
    expect(parts).toEqual(["postgres", "api", "web", "worker", "redis", "gateway", "db-backup"]);
  });

  it("shows the live values of the database, the api and the backup", () => {
    render(<WorkloadsCard data={data()} />);
    const postgres = region().getByRole("row", { name: /^postgres/ });
    expect(within(postgres).getByText("StatefulSet")).toBeTruthy();
    expect(within(postgres).getByText("1/1")).toBeTruthy();
    expect(within(postgres).getByText(/Keeps its own disk \(5Gi\)/)).toBeTruthy();
    const api = region().getByRole("row", { name: /^api/ });
    expect(within(api).getByText("Deployment, autoscaled")).toBeTruthy();
    expect(within(api).getByText("2/2")).toBeTruthy();
    expect(
      within(api).getByText(/2 to 5 copies, adds copies above 70% CPU \(CPU now 12%\)/),
    ).toBeTruthy();
    const backup = region().getByRole("row", { name: /^db-backup/ });
    expect(within(backup).getByText("every night at 3:00am Toronto")).toBeTruthy();
    expect(within(backup).getByText(/Last run: succeeded 11 h 59 min ago/)).toBeTruthy();
  });

  it("says not available where a value cannot be read, and still draws every row", () => {
    render(
      <WorkloadsCard
        data={data({
          workloads: null,
          hpa: null,
          storage: { claim: null, backup: null },
          errors: { workloads: "unavailable" },
        })}
      />,
    );
    expect(region().getAllByRole("row")).toHaveLength(8);
    expect(region().getAllByText("not available").length).toBeGreaterThanOrEqual(3);
    expect(region().getByText(/Keeps its own disk \(size not available\)/)).toBeTruthy();
  });
});
