// The "every container" card of the operations panel (D31): app pods with status, node, restarts and age.
const MS_PER_SECOND = 1000;
const GATEWAY_LABEL = "gateway.networking.k8s.io/gateway-name";
const APPS = ["api", "web", "worker", "postgres", "redis"] as const;
// The CloudNativePG cluster `pg` (D43, #207): its pods carry these labels (CloudNativePG 1.30 docs, read 3 Dec
// 2026). They are not relabelled `app: postgres`, because the Service `postgres` selects that label.
const CNPG_CLUSTER_LABEL = "cnpg.io/cluster";
const CNPG_ROLE_LABEL = "cnpg.io/instanceRole";
// The operator's initdb, import and join pods carry the cluster label too, and stay listed after they finish
const CNPG_JOB_LABEL = "cnpg.io/jobRole";
const DATABASE_CLUSTER = "pg";
const ROLES = ["primary", "replica", "unhealthy"] as const;
export const COMPONENT_ORDER = [...APPS, "gateway"] as const;

export type Component = (typeof COMPONENT_ORDER)[number];
export type Status = "Running" | "Starting" | "Stopping" | "Restarting" | "Failed" | "Unknown";
/** A database instance's role as the operator labels it; "unhealthy" is the old primary during a failover. */
export type Role = (typeof ROLES)[number];

export interface Container {
  component: Component;
  pod: string;
  status: Status;
  ready: boolean;
  node: string | null;
  restarts: number;
  startedAt: string | null;
  ageSeconds: number | null;
  /** When a container of the pod last stopped to be restarted (the newest of its containers), or null. */
  lastRestartAt: string | null;
  servingThisRequest: boolean;
  /** For a CloudNativePG database instance, its role; null for every other pod. */
  role: Role | null;
}

interface ContainerStatus {
  ready?: boolean;
  restartCount?: number;
  lastState?: { terminated?: { finishedAt?: string } };
  state?: { waiting?: { reason?: string } };
}
interface Pod {
  metadata: { name: string; labels?: Record<string, string>; deletionTimestamp?: string };
  spec?: { nodeName?: string };
  status?: { phase?: string; startTime?: string; containerStatuses?: ContainerStatus[] };
}

const isInstance = (labels: Record<string, string> = {}): boolean =>
  labels[CNPG_CLUSTER_LABEL] === DATABASE_CLUSTER && !labels[CNPG_JOB_LABEL];

/** The part a pod (or a workload's pod template) belongs to, from its labels, or null for anything else. */
export function componentOf(labels: Record<string, string> = {}): Component | null {
  if (labels[GATEWAY_LABEL]) return "gateway";
  if (isInstance(labels)) return "postgres";
  return APPS.find((app) => labels.app === app) ?? null;
}

const roleOf = (labels: Record<string, string> = {}): Role | null =>
  isInstance(labels) ? (ROLES.find((role) => labels[CNPG_ROLE_LABEL] === role) ?? null) : null;

/** The latest of some ISO times, ignoring the missing ones, or null. */
function newest(times: (string | undefined)[]): string | null {
  const known = times.filter((t): t is string => typeof t === "string");
  return known.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
}

function statusOf(pod: Pod, ready: boolean): Status {
  if (pod.metadata.deletionTimestamp) return "Stopping";
  const containers = pod.status?.containerStatuses ?? [];
  if (containers.some((c) => c.state?.waiting?.reason === "CrashLoopBackOff")) return "Restarting";
  const phase = pod.status?.phase;
  if (phase === "Running" && ready) return "Running";
  if (phase === "Pending" || phase === "Running") return "Starting";
  return phase === "Failed" ? "Failed" : "Unknown";
}

/** The panel's rows, in the order api, web, worker, postgres, redis, gateway, then by pod name. */
export function containersFrom(list: unknown, servingPod: string, nowMs: number): Container[] {
  const items = (list as { items?: Pod[] } | null)?.items;
  if (!Array.isArray(items)) throw new Error("pods: the reply was not a pod list");
  const rows = items.flatMap((pod): Container[] => {
    const component = componentOf(pod.metadata.labels);
    if (!component) return [];
    const statuses = pod.status?.containerStatuses ?? [];
    const ready = statuses.length > 0 && statuses.every((c) => c.ready === true);
    const startedAt = pod.status?.startTime ?? null;
    return [
      {
        component,
        pod: pod.metadata.name,
        status: statusOf(pod, ready),
        ready,
        node: pod.spec?.nodeName ?? null,
        restarts: statuses.reduce((sum, c) => sum + (c.restartCount ?? 0), 0),
        startedAt,
        ageSeconds: startedAt ? Math.round((nowMs - Date.parse(startedAt)) / MS_PER_SECOND) : null,
        lastRestartAt: newest(statuses.map((c) => c.lastState?.terminated?.finishedAt)),
        servingThisRequest: pod.metadata.name === servingPod,
        role: roleOf(pod.metadata.labels),
      },
    ];
  });
  return rows.sort(
    (a, b) =>
      COMPONENT_ORDER.indexOf(a.component) - COMPONENT_ORDER.indexOf(b.component) ||
      a.pod.localeCompare(b.pod),
  );
}

/**
 * The CloudNativePG instances in a pod list and the ready primary among them (#207). `instances` is 0 before
 * the cut-over, when the database is still the StatefulSet's postgres-0; `primary` is null while there is no
 * ready primary, as in the seconds of a failover.
 */
export function databaseOf(list: unknown): {
  instances: number;
  primary: string | null;
  /** A ready, running replica (the first by name), or null (D45 D). */
  replica: string | null;
  /** Every instance is running as primary or replica: no switchover or stop under way (D45 D). */
  settled: boolean;
} {
  const rows = containersFrom(list, "", 0);
  const items = (list as { items: Pod[] }).items;
  const names = new Set(
    items.filter((pod) => isInstance(pod.metadata.labels)).map((pod) => pod.metadata.name),
  );
  const readyAs = (role: string) =>
    rows
      .filter(
        (row) => names.has(row.pod) && row.role === role && row.ready && row.status === "Running",
      )
      .map((row) => row.pod)
      .sort()[0] ?? null;
  const instanceRows = rows.filter((row) => names.has(row.pod));
  const settled =
    instanceRows.length === names.size &&
    instanceRows.every(
      (row) => (row.role === "primary" || row.role === "replica") && row.status === "Running",
    );
  return {
    instances: names.size,
    primary: readyAs("primary"),
    replica: readyAs("replica"),
    settled,
  };
}
