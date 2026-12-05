// D45 D: the database pod the restart drill names. On the CloudNativePG cluster the API evicts the ready
// replica, and only while a ready primary exists (api/src/lib/ops/drill.ts); this mirrors that rule so the
// button names the pod the API will stop. Without a cluster the drill stops the single old pod.
const readyAs = (rows, role) =>
  rows
    .filter((c) => c.role === role && c.ready && c.status === "Running")
    .map((c) => c.pod)
    .sort()[0] ?? null;

// The old StatefulSet's pod (the API's LEGACY_POSTGRES_POD); every other database pod is a cluster instance,
// labelled with a role or not yet
const LEGACY_POD = "postgres-0";
const settled = (instances) =>
  instances.every((c) => (c.role === "primary" || c.role === "replica") && c.status === "Running");

/** `{kind: "replica", pod}` (pod null when none would be chosen) or `{kind: "legacy", pod: null}`. */
export function databaseDrill(containers) {
  const instances = (containers ?? []).filter(
    (c) => c.component === "postgres" && c.pod !== LEGACY_POD,
  );
  if (instances.length === 0) return { kind: "legacy", pod: null };
  const primary = readyAs(instances, "primary");
  return {
    kind: "replica",
    pod: primary && settled(instances) ? readyAs(instances, "replica") : null,
  };
}
