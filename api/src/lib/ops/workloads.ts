// Desired and ready copies per part (D35): the health summary's "api 2/2" lines. A pod list cannot give
// the desired count, so this reads the Deployments and StatefulSets and matches each to a part by the
// labels of its pod template, as the pods carry them. The database is the CloudNativePG Cluster when there is one
// (D45 B): its desired and ready instances, and the old StatefulSet no longer counts toward it.
import { COMPONENT_ORDER, componentOf, type Component } from "./containers.js";

export interface Workload {
  component: Component;
  desired: number;
  ready: number;
  /** For the database when it is a CloudNativePG Cluster: the Cluster's name. */
  cluster?: string;
}

interface ClusterReply {
  kind?: string;
  metadata?: { name?: string };
  spec?: { instances?: number };
  status?: { readyInstances?: number };
}

function clusterWorkload(reply: unknown): Workload {
  const c = reply as ClusterReply | null;
  if (c?.kind !== "Cluster" || typeof c.spec?.instances !== "number") {
    throw new Error("workloads: the reply was not the Cluster");
  }
  return {
    component: "postgres",
    desired: c.spec.instances,
    ready: c.status?.readyInstances ?? 0,
    cluster: c.metadata?.name ?? "pg",
  };
}

interface Item {
  spec?: { replicas?: number; template?: { metadata?: { labels?: Record<string, string> } } };
  status?: { readyReplicas?: number };
}

function itemsOf(reply: unknown): Item[] {
  const items = (reply as { items?: Item[] } | null)?.items;
  if (!Array.isArray(items)) throw new Error("workloads: the reply was not a list");
  return items;
}

/**
 * One row per part that has a workload, in the order of the Containers card; other workloads are left out.
 * `cluster` is the CloudNativePG Cluster, or null where there is none.
 */
export function workloadsFrom(
  deployments: unknown,
  statefulSets: unknown,
  cluster: unknown = null,
): Workload[] {
  const items = [...itemsOf(deployments), ...itemsOf(statefulSets)];
  const database = cluster === null ? null : clusterWorkload(cluster);
  return COMPONENT_ORDER.flatMap((component): Workload[] => {
    if (database && component === "postgres") return [database];
    const mine = items.filter(
      (item) => componentOf(item.spec?.template?.metadata?.labels) === component,
    );
    if (mine.length === 0) return [];
    return [
      {
        component,
        desired: mine.reduce((sum, item) => sum + (item.spec?.replicas ?? 0), 0),
        ready: mine.reduce((sum, item) => sum + (item.status?.readyReplicas ?? 0), 0),
      },
    ];
  });
}
