// D45 D: the database pod the restart drill names. On the CloudNativePG cluster the API evicts the ready
// replica, and only while a ready primary exists (api/src/lib/ops/drill.ts); this mirrors that rule so the
// button names the pod the API will stop. Without a cluster the drill stops the single old pod.
const readyAs = (rows, role) =>
  rows
    .filter((c) => c.role === role && c.ready && c.status === "Running")
    .map((c) => c.pod)
    .sort()[0] ?? null;

/** `{kind: "replica", pod}` (pod null when none would be chosen) or `{kind: "legacy", pod: null}`. */
export function databaseDrill(containers) {
  const instances = (containers ?? []).filter((c) => c.component === "postgres" && c.role);
  if (instances.length === 0) return { kind: "legacy", pod: null };
  const primary = readyAs(instances, "primary");
  return { kind: "replica", pod: primary ? readyAs(instances, "replica") : null };
}
