// How full the database disk is (D35), from the kubelet's volume statistics, which Prometheus's `kubelet`
// job keeps for the app's claims (D47). The highest percent over the claims, so with two database copies
// the fuller disk decides. With no series (Prometheus down, or no claim mounted) the answer is null, which
// the page shows as "not measured". A missing series is never turned into a number.
import type { Query } from "./traffic.js";

const PERCENT = 100;
// The StatefulSet's claim and the claims of the CloudNativePG instances (named like the pods: pg-1, pg-2, ...)
const SELECT = 'namespace="contentcollab",persistentvolumeclaim=~"data-postgres-0|pg-[0-9]+"';

export const DISK_QUERY = `${PERCENT} * max(kubelet_volume_stats_used_bytes{${SELECT}} / kubelet_volume_stats_capacity_bytes{${SELECT}})`;

export const diskUsedFrom = (query: Query): Promise<number | null> => query(DISK_QUERY);
