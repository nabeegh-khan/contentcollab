// The status badge of each Operations card (D52), read from the snapshot the API already sends. A section the API
// could not read is "unknown" (No data): a failed read is not proof the part is down.
export const BADGES = {
  healthy: { word: "Healthy", shape: "●" },
  degraded: { word: "Degraded", shape: "▲" },
  down: { word: "Down", shape: "■" },
  unknown: { word: "No data", shape: "○" },
};

import { alertRows, trafficLine } from "./health.js";

// A health-summary state as a badge state
const FROM_HEALTH = { ok: "healthy", check: "degraded", unknown: "unknown" };

const isMissing = (value) => value === null || value === undefined;

// All good, some good or none good: the shape of most rules below
function byCount(good, total) {
  if (total === 0 || good === 0) return "down";
  return good === total ? "healthy" : "degraded";
}

export function podsStatus(data) {
  const rows = data.containers;
  if (!rows) return "unknown";
  return byCount(rows.filter((c) => c.status === "Running").length, rows.length);
}

export function workloadsStatus(data) {
  const rows = data.workloads;
  if (!rows || rows.length === 0) return "unknown";
  if (rows.every((w) => w.ready >= w.desired)) return "healthy";
  return rows.every((w) => w.ready === 0) ? "down" : "degraded";
}

export function databaseStatus(data) {
  // Without the pod list the roles are unknown, which is not proof the primary is down
  if (!data.database || !data.containers) return "unknown";
  const instances = (data.containers ?? []).filter((c) => c.role);
  const running = (role) => instances.some((c) => c.role === role && c.status === "Running");
  if (!running("primary")) return "down";
  const standbys = instances.filter((c) => c.role !== "primary");
  return standbys.every((c) => c.status === "Running") ? "healthy" : "degraded";
}

export function storageStatus(data) {
  const { claim, diskUsedPercent, backup } = data.storage ?? {};
  if (!claim) return "unknown";
  if (claim.phase !== "Bound") return "down";
  const limit = data.alerts?.thresholdPercent;
  const full = !isMissing(diskUsedPercent) && !isMissing(limit) && diskUsedPercent > limit;
  const failed = backup?.lastRun?.result === "Failed";
  return full || failed ? "degraded" : "healthy";
}

export function hpaStatus(data) {
  const hpa = data.hpa;
  if (!hpa) return "unknown";
  if (hpa.currentReplicas === 0) return "down";
  return hpa.currentReplicas >= hpa.desiredReplicas ? "healthy" : "degraded";
}

export function nodesStatus(data) {
  const nodes = data.nodes;
  if (!nodes || nodes.length === 0) return "unknown";
  // The line of the alerts table, so a node shown "Over" there is not "Healthy" here
  const limit = data.alerts?.thresholdPercent;
  if (isMissing(limit)) return "unknown";
  const busy = nodes.some((n) => n.cpuPercent > limit || n.memoryPercent > limit);
  return busy ? "degraded" : "healthy";
}

// The traffic line of the health summary decides, so the card and the summary never disagree
export function trafficStatus(data) {
  if (!data.traffic) return "unknown";
  return FROM_HEALTH[trafficLine(data).state];
}

export function functionStatus(data) {
  const card = data.functions;
  if (!card?.configured || !card.invocations?.length) return "unknown";
  // The newest invocation comes first in the list the API sends
  return card.invocations[0].outcome === "function" ? "healthy" : "degraded";
}

export function alertsStatus(data) {
  if (!data.alerts) return "unknown";
  const measured = alertRows(data).filter((row) => !isMissing(row.valuePercent));
  const firing = typeof data.alerts.firingRules === "number" ? data.alerts.firingRules : null;
  if (measured.length === 0 && firing === null) return "unknown";
  const over = measured.some((row) => row.valuePercent > row.thresholdPercent);
  return over || firing > 0 ? "degraded" : "healthy";
}

export function queueStatus(data) {
  return isMissing(data.queue?.depth) ? "unknown" : "healthy";
}
