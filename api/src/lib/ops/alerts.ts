// The alert table (D35): the three DigitalOcean policies of scripts/alerts.sh, next to what Prometheus reads now.
// Prometheus reads the kubelet's usage of each node, not the droplet, so the figures are close to DigitalOcean's,
// not equal; the status is ours, DigitalOcean only sends the email. A test keeps the numbers equal to the script.
import type { Query } from "./traffic.js";

export const ALERT_THRESHOLD_PERCENT = 80;
export const ALERT_WINDOW_MINUTES = 5;
const PERCENT = 100;

// The busiest node: any one droplet over its limit is enough for DigitalOcean to send the email
export const ALERT_QUERIES = {
  cpu: `${PERCENT} * max(sum by (node) (rate(node_cpu_usage_seconds_total[2m])) / on(node) sum by (node) (kube_node_status_allocatable{resource="cpu"}))`,
  memory: `${PERCENT} * max(sum by (node) (node_memory_working_set_bytes) / on(node) sum by (node) (kube_node_status_allocatable{resource="memory"}))`,
} as const;

// The alerting rules of k8s/observability/prometheus/alert-rules.yml (D48). Prometheus keeps an ALERTS series per
// pending or firing alert; with none firing the count is an empty vector, so `or vector(0)` makes it 0, not "no data"
export const FIRING_RULES_QUERY = 'count(ALERTS{alertstate="firing"}) or vector(0)';

export interface AlertRow {
  metric: "CPU" | "Memory" | "Disk";
  thresholdPercent: number;
  valuePercent: number | null;
}

export interface AlertsCard {
  thresholdPercent: number;
  windowMinutes: number;
  rows: AlertRow[];
  /** Prometheus alerts firing now (D48); null when Prometheus gave no number. */
  firingRules: number | null;
}

/** Disk has no node-disk series in Prometheus here, so its value is null (not measured), never a guess. */
export async function alertsFrom(query: Query): Promise<AlertsCard> {
  const [cpu, memory, firingRules] = await Promise.all([
    query(ALERT_QUERIES.cpu),
    query(ALERT_QUERIES.memory),
    query(FIRING_RULES_QUERY),
  ]);
  const row = (metric: AlertRow["metric"], valuePercent: number | null): AlertRow => ({
    metric,
    thresholdPercent: ALERT_THRESHOLD_PERCENT,
    valuePercent,
  });
  return {
    thresholdPercent: ALERT_THRESHOLD_PERCENT,
    windowMinutes: ALERT_WINDOW_MINUTES,
    rows: [row("CPU", cpu), row("Memory", memory), row("Disk", null)],
    firingRules,
  };
}
