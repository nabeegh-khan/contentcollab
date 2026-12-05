// The rows of the Workloads card (D44): what `kubectl get statefulset,deploy,hpa,cronjob` shows, in plain words.
// Counts, sizes, the autoscaler and the backup are read from the snapshot; only kind and meaning are fixed wording.
import { backupText } from "./health.js";

const NOT_AVAILABLE = "not available";
const NIGHT_UNTIL_HOUR = 6;
const NOON = 12;
const MAX_MINUTE = 59;
const MAX_HOUR = 23;
const DAILY = /^(\d{1,2}) (\d{1,2}) \* \* \*$/;

const known = (value) => value !== null && value !== undefined;

// "America/New_York" becomes "New York": the city is the last part of the zone's name
const cityOf = (timeZone) => timeZone.split("/").pop().replaceAll("_", " ");

/** "0 3 * * *" in America/Toronto is "every night at 3:00am Toronto"; null when there is no schedule. */
export function scheduleInWords(schedule, timeZone) {
  if (!schedule) return null;
  const daily = DAILY.exec(schedule.trim());
  const asWritten = `schedule ${schedule}${timeZone ? ` (${timeZone})` : ""}`;
  if (!daily) return asWritten;
  const [minute, hour] = [Number(daily[1]), Number(daily[2])];
  if (minute > MAX_MINUTE || hour > MAX_HOUR) return asWritten;
  const clock = `${hour % NOON === 0 ? NOON : hour % NOON}:${String(minute).padStart(2, "0")}${hour < NOON ? "am" : "pm"}`;
  const when = `every ${hour < NIGHT_UNTIL_HOUR ? "night" : "day"} at ${clock}`;
  return timeZone ? `${when} ${cityOf(timeZone)}` : `${when} (cluster clock)`;
}

const readyOf = (data, component) => {
  const found = (data.workloads ?? []).find((w) => w.component === component);
  return found ? `${found.ready}/${found.desired}` : NOT_AVAILABLE;
};

const databaseOf = (data) => (data.workloads ?? []).find((w) => w.component === "postgres");

// D45 B: the CloudNativePG cluster, with each instance's role and node from the pod list
const instanceText = (c) =>
  c.role === "primary" || c.role === "replica"
    ? `${c.role} ${c.pod} on ${c.node ?? "node not available"}`
    : `${c.pod} on ${c.node ?? "node not available"} (${c.role})`;

function clusterMeaning(data, workload, size) {
  const head =
    workload.desired === 1
      ? `1 instance, on its own disk (${size})`
      : `${workload.desired} instances, each on its own disk (${size})`;
  if (!data.containers) return `${head}: pods not available`;
  const listed = data.containers.filter((c) => c.component === "postgres" && c.role);
  if (listed.length === 0) return `${head}: no instance pod listed`;
  const missing = workload.desired - listed.length;
  const tail = missing > 0 ? `; ${missing} not listed` : "";
  return `${head}: ${listed.map(instanceText).join(", ")}${tail}`;
}

function databaseMeaning(data) {
  const size = data.storage?.claim?.capacity ?? "size not available";
  const workload = databaseOf(data);
  if (workload?.cluster) return clusterMeaning(data, workload, size);
  return `Keeps its own disk (${size}); a restarted pod gets the same disk back`;
}

function databaseKind(data) {
  const cluster = databaseOf(data)?.cluster;
  return cluster ? `CloudNativePG cluster ${cluster}` : "StatefulSet";
}

function apiMeaning(data) {
  const hpa = data.hpa;
  if (!hpa) return "Holds no data; copies and CPU: not available";
  const cpu = known(hpa.cpuPercent) ? `${hpa.cpuPercent}%` : "not read yet";
  const range = `${hpa.minReplicas} to ${hpa.maxReplicas} copies`;
  const trigger = known(hpa.cpuTargetPercent)
    ? `, adds copies above ${hpa.cpuTargetPercent}% CPU`
    : "";
  return `Holds no data; ${range}${trigger} (CPU now ${cpu})`;
}

function backupRow(data, nowMs) {
  const backup = data.storage?.backup;
  const when = backup ? scheduleInWords(backup.schedule, backup.timeZone) : null;
  const last = backup ? backupText(backup, nowMs) : NOT_AVAILABLE;
  return {
    part: "db-backup",
    kind: "CronJob",
    ready: when ?? NOT_AVAILABLE,
    meaning: `Nightly copy of the database. Last run: ${last}`,
  };
}

/** One row per part, in the order of the talk; a value that cannot be read is "not available". */
export function workloadRows(data, nowMs) {
  const row = (part, kind, meaning) => ({ part, kind, ready: readyOf(data, part), meaning });
  return [
    row("postgres", databaseKind(data), databaseMeaning(data)),
    row("api", "Deployment, autoscaled", apiMeaning(data)),
    row("web", "Deployment", "Serves the pages people see; holds no data"),
    row(
      "worker",
      "Deployment",
      "Does the slow jobs in the background from the Redis queue: share and mention emails",
    ),
    row(
      "redis",
      "Deployment",
      "Short-term memory for the queue and live updates; no disk, so it starts empty",
    ),
    row(
      "gateway",
      "Deployment",
      "The front door: takes traffic from outside and sends it to web or api",
    ),
    backupRow(data, nowMs),
  ];
}
