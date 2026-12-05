// Checks on the observability stack of ARCHITECTURE D19, part a (#109, #55):
// what the rendered manifests must hold before they reach the cluster.
//
//   node --test k8s/observability/*.test.mjs   # needs kubectl and yq (mikefarah, v4) on PATH
//
// The manifests are rendered with `kubectl kustomize` and turned into JSON by
// yq, so the test reads exactly what `kubectl apply -k` would send.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const NS = "observability";

function render() {
  const yaml = execFileSync("kubectl", ["kustomize", here], { encoding: "utf8" });
  const json = execFileSync("yq", ["-o=json", "-I=0", "."], { input: yaml, encoding: "utf8" });
  return json
    .split("\n")
    .filter((line) => line.trim() !== "" && line.trim() !== "null")
    .map((line) => JSON.parse(line));
}

const objects = render();
const byKind = (kind) => objects.filter((o) => o.kind === kind);
const find = (kind, name) => objects.find((o) => o.kind === kind && o.metadata.name === name);
const containersOf = (o) => [
  ...(o.spec.template.spec.initContainers ?? []),
  ...o.spec.template.spec.containers,
];
const workloads = () => objects.filter((o) => ["Deployment", "StatefulSet", "DaemonSet"].includes(o.kind));

// Kubernetes memory quantities used here: Mi, Gi, or plain bytes
function mebibytes(q) {
  const m = /^(\d+)(Mi|Gi)?$/.exec(String(q));
  assert.ok(m, `unsupported memory quantity ${q}`);
  const n = Number(m[1]);
  return m[2] === "Gi" ? n * 1024 : m[2] === "Mi" ? n : n / 2 ** 20;
}

test("renders Prometheus, kube-state-metrics and Grafana", () => {
  for (const name of ["prometheus", "kube-state-metrics", "grafana"]) {
    assert.ok(find("Deployment", name), `Deployment ${name} missing`);
    assert.ok(find("Service", name), `Service ${name} missing`);
  }
  assert.ok(find("Namespace", NS), "Namespace observability missing");
});

test("every namespaced object is in the observability namespace", () => {
  const clusterScoped = new Set(["Namespace", "ClusterRole", "ClusterRoleBinding"]);
  const stray = objects
    .filter((o) => !clusterScoped.has(o.kind) && o.metadata.namespace !== NS)
    .map((o) => `${o.kind}/${o.metadata.name}`);
  assert.deepEqual(stray, []);
});

test("nothing is exposed outside the cluster", () => {
  for (const svc of byKind("Service")) {
    assert.ok(!svc.spec.type || svc.spec.type === "ClusterIP", `${svc.metadata.name} is ${svc.spec.type}`);
  }
  for (const kind of ["Ingress", "HTTPRoute", "Gateway"]) assert.deepEqual(byKind(kind), []);
});

test("every image has a pinned version, never latest", () => {
  for (const w of workloads()) {
    for (const c of containersOf(w)) {
      assert.match(c.image, /:[^:/]+$/, `${w.metadata.name}/${c.name} has no tag`);
      assert.doesNotMatch(c.image, /:latest$/, `${w.metadata.name}/${c.name} uses latest`);
    }
  }
});

test("each container sets memory and CPU requests and a memory limit (OBS-5)", () => {
  for (const w of workloads()) {
    for (const c of containersOf(w)) {
      const r = c.resources ?? {};
      assert.ok(r.requests?.memory, `${w.metadata.name}/${c.name}: no memory request`);
      assert.ok(r.requests?.cpu, `${w.metadata.name}/${c.name}: no CPU request`);
      assert.ok(r.limits?.memory, `${w.metadata.name}/${c.name}: no memory limit`);
    }
  }
});

// Grafana measured 259 MiB in use, peak 264 MiB, once started at a 512 MiB limit
// (11 Nov 2026); at 192 MiB it was OOMKilled. Its official minimum is 512 MB.
test("memory requests match the D19 budget for part a: 480 MiB at most", () => {
  const budget = { prometheus: 192, "kube-state-metrics": 32, grafana: 256 };
  let total = 0;
  for (const [name, mi] of Object.entries(budget)) {
    const d = find("Deployment", name);
    const sum = containersOf(d).reduce((s, c) => s + mebibytes(c.resources.requests.memory), 0);
    assert.ok(sum <= mi, `${name} requests ${sum} MiB, budget ${mi}`);
    total += sum;
  }
  assert.ok(total <= 480, `part a requests ${total} MiB`);
});

test("one replica each, and containers run as non-root without privilege escalation", () => {
  for (const w of workloads()) {
    assert.equal(w.spec.replicas ?? 1, 1, `${w.metadata.name} replicas`);
    const pod = w.spec.template.spec;
    for (const c of containersOf(w)) {
      const nonRoot = c.securityContext?.runAsNonRoot ?? pod.securityContext?.runAsNonRoot;
      assert.equal(nonRoot, true, `${w.metadata.name}/${c.name} runAsNonRoot`);
      assert.equal(c.securityContext?.allowPrivilegeEscalation, false, `${w.metadata.name}/${c.name} allowPrivilegeEscalation`);
    }
  }
});

test("Prometheus keeps 24 hours, at most 1 GB, on an emptyDir", () => {
  const d = find("Deployment", "prometheus");
  const c = d.spec.template.spec.containers.find((x) => x.name === "prometheus");
  assert.ok(c.args.includes("--storage.tsdb.retention.time=24h"), "retention.time");
  assert.ok(c.args.includes("--storage.tsdb.retention.size=1GB"), "retention.size");
  const data = d.spec.template.spec.volumes.find((v) => v.name === "data");
  assert.ok(data?.emptyDir, "data volume is an emptyDir");
  assert.ok(data.emptyDir.sizeLimit, "emptyDir has a sizeLimit");
});

test("Prometheus may read nodes' metrics, but not proxy to them or read Secrets", () => {
  const role = find("ClusterRole", "prometheus");
  assert.ok(role, "ClusterRole prometheus missing");
  const resources = role.rules.flatMap((r) => r.resources);
  assert.ok(resources.includes("nodes/metrics"), "nodes/metrics");
  assert.ok(!resources.includes("nodes/proxy"), "nodes/proxy is not granted");
  assert.ok(!resources.includes("secrets"), "secrets are not granted");
  for (const r of role.rules) {
    assert.ok(r.verbs.every((v) => ["get", "list", "watch"].includes(v)), `write verb in ${r.resources}`);
  }
});

// Pods are watched for the restart alert (D48); still the app namespace only, still read-only
test("kube-state-metrics watches only HPAs, pods (app namespace) and nodes", () => {
  const c = find("Deployment", "kube-state-metrics").spec.template.spec.containers[0];
  assert.ok(c.args.includes("--resources=horizontalpodautoscalers,nodes,pods"), "--resources");
  const role = find("ClusterRole", "kube-state-metrics");
  const kinds = role.rules.flatMap((r) => r.resources);
  assert.deepEqual(kinds.sort(), ["horizontalpodautoscalers", "nodes", "pods"]);
  for (const r of role.rules) assert.deepEqual([...r.verbs].sort(), ["list", "watch"], `verbs on ${r.resources}`);
  assert.ok(c.args.includes("--namespaces=contentcollab"), "--namespaces");
});

test("Grafana takes its admin password from a Secret and phones nowhere", () => {
  const c = find("Deployment", "grafana").spec.template.spec.containers.find((x) => x.name === "grafana");
  const env = Object.fromEntries(c.env.map((e) => [e.name, e]));
  assert.equal(env.GF_SECURITY_ADMIN_PASSWORD?.valueFrom?.secretKeyRef?.name, "grafana-admin");
  assert.equal(env.GF_AUTH_ANONYMOUS_ENABLED?.value, "false");
  assert.equal(env.GF_ANALYTICS_REPORTING_ENABLED?.value, "false");
  assert.equal(env.GF_ANALYTICS_CHECK_FOR_UPDATES?.value, "false");
  // Grafana 13 otherwise downloads its preinstalled plugins from grafana.com at every start
  assert.equal(env.GF_PLUGINS_PREINSTALL_DISABLED?.value, "true");
  assert.equal(find("Secret", "grafana-admin"), undefined, "the password Secret is created by the install script, not committed");
});

// D37: the Operations page shows the dashboard in an iframe on the same origin. Grafana answers
// X-Frame-Options: deny unless allow_embedding is on; the login stays the gate and the cookie stays lax.
test("Grafana may be framed by the app, keeps its login and keeps its lax cookie", () => {
  const c = find("Deployment", "grafana").spec.template.spec.containers.find((x) => x.name === "grafana");
  const env = Object.fromEntries(c.env.map((e) => [e.name, e]));
  assert.equal(env.GF_SECURITY_ALLOW_EMBEDDING?.value, "true");
  assert.equal(env.GF_AUTH_ANONYMOUS_ENABLED?.value, "false", "no anonymous viewer");
  assert.equal(env.GF_SECURITY_COOKIE_SAMESITE, undefined, "SameSite stays at Grafana's default, lax");
  assert.equal(env.GF_AUTH_DISABLE_LOGIN_FORM, undefined, "the login form stays");
});

test("Grafana has room to start: 512 MiB limit, a startup probe that outlasts its first start", () => {
  const c = find("Deployment", "grafana").spec.template.spec.containers.find((x) => x.name === "grafana");
  assert.ok(mebibytes(c.resources.limits.memory) >= 512, `limit ${c.resources.limits.memory}`);
  const sp = c.startupProbe;
  assert.ok(sp?.httpGet?.path === "/api/health", "startupProbe on /api/health");
  // About 60 s to first start at 1 CPU; allow five minutes
  assert.ok((sp.periodSeconds ?? 10) * (sp.failureThreshold ?? 3) >= 300, "startupProbe allows 300 s");
});

test("Grafana's Prometheus data source points at the Prometheus Service", () => {
  const cm = byKind("ConfigMap").find((m) => Object.keys(m.data ?? {}).includes("datasources.yaml"));
  assert.ok(cm, "datasources ConfigMap missing");
  const text = cm.data["datasources.yaml"];
  assert.match(text, /uid: prometheus/);
  assert.match(text, /url: http:\/\/prometheus\.observability\.svc:9090/);
  const svc = find("Service", "prometheus");
  assert.equal(svc.spec.ports[0].port, 9090);
});

test("the Prometheus config scrapes the api, the kubelet and kube-state-metrics", () => {
  const cm = byKind("ConfigMap").find((m) => Object.keys(m.data ?? {}).includes("prometheus.yml"));
  assert.ok(cm, "prometheus.yml ConfigMap missing");
  const text = cm.data["prometheus.yml"];
  for (const job of ["api", "kubelet-resource", "kubelet-cadvisor", "kube-state-metrics"]) {
    assert.match(text, new RegExp(`job_name: ${job}\\b`), `job ${job}`);
  }
  assert.match(text, /metrics_path: \/metrics\/resource/);
  assert.match(text, /metrics_path: \/metrics\/cadvisor/);
  assert.doesNotMatch(text, /insecure_skip_verify: true/, "kubelet TLS stays verified");
  // EndpointSlices also list not-ready and terminating pods; only ready ones are scraped
  assert.match(text, /__meta_kubernetes_endpointslice_endpoint_conditions_ready\][\s\S]*?regex: "?true"?/);
});

// D47 (#202): the kubelet's /metrics, for the database disk's used space. Only the
// two volume series of the app's namespace are kept, so the job adds a few series,
// not the kubelet's hundreds. /metrics is authorized as nodes/metrics, as above.
test("the kubelet job keeps only the app's volume statistics", () => {
  const cm = byKind("ConfigMap").find((m) => Object.keys(m.data ?? {}).includes("prometheus.yml"));
  const config = JSON.parse(
    execFileSync("yq", ["-o=json", "-I=0", "."], { input: cm.data["prometheus.yml"], encoding: "utf8" }),
  );
  const job = config.scrape_configs.find((j) => j.job_name === "kubelet");
  assert.ok(job, "job kubelet missing");
  assert.equal(job.scheme, "https");
  assert.equal(job.metrics_path, "/metrics");
  assert.equal(job.tls_config?.ca_file, "/var/run/secrets/kubernetes.io/serviceaccount/ca.crt");
  assert.ok(!job.tls_config?.insecure_skip_verify, "kubelet TLS stays verified");
  assert.equal(job.authorization?.credentials_file, "/var/run/secrets/kubernetes.io/serviceaccount/token");
  assert.deepEqual(job.kubernetes_sd_configs, [{ role: "node" }]);
  const keeps = (job.metric_relabel_configs ?? []).filter((r) => r.action === "keep");
  const keepOn = (label) => keeps.find((r) => (r.source_labels ?? []).join(",") === label);
  assert.ok(keepOn("__name__"), "no keep rule on the metric name");
  const names = new RegExp(`^(?:${keepOn("__name__").regex})$`);
  for (const kept of ["kubelet_volume_stats_used_bytes", "kubelet_volume_stats_capacity_bytes"]) {
    assert.match(kept, names, `${kept} is kept`);
  }
  for (const dropped of ["kubelet_volume_stats_available_bytes", "kubelet_volume_stats_inodes", "kubelet_running_pods"]) {
    assert.doesNotMatch(dropped, names, `${dropped} is dropped`);
  }
  assert.equal(keepOn("namespace")?.regex, "contentcollab");
});

// The API's disk query (api/src/lib/ops/disk.ts) is tested by promtool against
// the series the kubelet job keeps; this keeps the two strings identical.
test("the API's disk query is covered by the promtool expression tests", () => {
  const src = readFileSync(join(here, "..", "..", "api", "src", "lib", "ops", "disk.ts"), "utf8");
  const percent = /const PERCENT = (\d+);/.exec(src)?.[1];
  const select = /const SELECT = '([^']+)';/.exec(src)?.[1];
  const template = /export const DISK_QUERY = `([^`]+)`;/.exec(src)?.[1];
  assert.ok(percent && select && template, "disk.ts no longer has PERCENT, SELECT and DISK_QUERY");
  const query = template.replaceAll("${PERCENT}", percent).replaceAll("${SELECT}", select);
  assert.ok(!query.includes("${"), `unresolved placeholder in ${query}`);
  const tested = JSON.parse(
    execFileSync("yq", ["-o=json", "-I=0", "[.tests[].promql_expr_test[].expr]"], {
      input: readFileSync(join(here, "prometheus", "dashboard.test.yml"), "utf8"),
      encoding: "utf8",
    }),
  );
  assert.ok(tested.includes(query), `untested disk query: ${query}`);
});

// The alert rules (D48) are evaluated only if prometheus.yml names their file
// and the file sits next to it in the same ConfigMap, mounted at /etc/prometheus
test("Prometheus loads the alert rules from its own ConfigMap", () => {
  const cm = byKind("ConfigMap").find((m) => Object.keys(m.data ?? {}).includes("prometheus.yml"));
  assert.ok(cm, "prometheus.yml ConfigMap missing");
  assert.ok(cm.data["alert-rules.yml"], "alert-rules.yml is not in the Prometheus ConfigMap");
  const yqJson = (expr, input) => JSON.parse(execFileSync("yq", ["-o=json", "-I=0", expr], { input, encoding: "utf8" }));
  assert.deepEqual(yqJson(".rule_files", cm.data["prometheus.yml"]), ["alert-rules.yml"]);
  const alerts = yqJson("[.groups[].rules[].alert]", cm.data["alert-rules.yml"]);
  assert.deepEqual(alerts.sort(), ["ApiErrorRatioHigh", "ApiLatencyP95High", "ContainerRestartsHigh", "DatabaseDiskHigh"]);
});

// The dashboard is plain JSON, read straight from the repository
const dashboard = JSON.parse(readFileSync(join(here, "grafana", "dashboards", "contentcollab.json"), "utf8"));
const exprsOf = (p) => (p.targets ?? []).map((t) => t.expr).join("\n");

test("the dashboard has the five panels of D19", () => {
  const titles = dashboard.panels.map((p) => p.title);
  const want = [/request rate/i, /5xx/i, /p95/i, /replicas/i, /node memory/i];
  for (const re of want) assert.ok(titles.some((t) => re.test(t)), `no panel matching ${re}`);
  for (const p of dashboard.panels) {
    assert.equal(p.datasource?.uid, "prometheus", `${p.title} datasource`);
    assert.ok(exprsOf(p).length > 0, `${p.title} has no query`);
  }
});

test("each panel queries the series its title names", () => {
  const panel = (re) => dashboard.panels.find((p) => re.test(p.title));
  assert.match(exprsOf(panel(/request rate/i)), /rate\(http_requests_total/);
  // http_errors_total has a route label both before and after PR #102
  assert.match(exprsOf(panel(/5xx/i)), /http_errors_total/);
  assert.match(exprsOf(panel(/5xx/i)), /by \(route\)/);
  // prom-client has no series for a labelled counter until it first counts, so
  // with no errors the share must be 0, not "No data"
  assert.match(exprsOf(panel(/5xx/i)), /\bor\b 0 \*/);
  // The scrape of /metrics and the readiness probe on /health are not traffic
  assert.match(exprsOf(panel(/request rate/i)), /route!~"\/metrics\|\/health"/);
  assert.match(exprsOf(panel(/p95/i)), /histogram_quantile\(0\.95,.*http_request_duration_seconds_bucket/s);
  assert.match(exprsOf(panel(/p95/i)), /\ble\b/);
  assert.match(exprsOf(panel(/replicas/i)), /kube_horizontalpodautoscaler_status_current_replicas/);
  assert.match(exprsOf(panel(/replicas/i)), /kube_horizontalpodautoscaler_status_desired_replicas/);
  assert.match(exprsOf(panel(/replicas/i)), /kube_horizontalpodautoscaler_spec_max_replicas/);
  assert.match(panel(/replicas/i).title, /maximum/);
  assert.match(exprsOf(panel(/node memory/i)), /node_memory_working_set_bytes/);
  assert.match(exprsOf(panel(/node memory/i)), /kube_node_status_allocatable/);
});

// The label contract between prometheus.yml and the queries is tested by
// promtool against synthetic series (prometheus/dashboard.test.yml, run in CI);
// this keeps that file's expressions identical to the dashboard's.
test("every dashboard query is covered by the promtool expression tests", () => {
  const file = join(here, "prometheus", "dashboard.test.yml");
  assert.ok(existsSync(file), "prometheus/dashboard.test.yml missing");
  const yamlText = readFileSync(file, "utf8");
  const tested = JSON.parse(execFileSync("yq", ["-o=json", "-I=0", "[.tests[].promql_expr_test[].expr]"], { input: yamlText, encoding: "utf8" }));
  for (const p of dashboard.panels) {
    for (const t of p.targets) assert.ok(tested.includes(t.expr), `untested query in "${p.title}": ${t.expr}`);
  }
});

// The CI job is what runs promtool; a step that cannot run proves nothing.
// A literal backslash-n in a run block once made docker read "n" as the image.
test("the CI job runs promtool on the config and on the dashboard tests", () => {
  const ci = join(here, "..", "..", ".github", "workflows", "ci.yml");
  const runs = JSON.parse(
    execFileSync("yq", ["-o=json", "-I=0", "[.jobs.observability.steps[].run | select(. != null)]"], {
      input: readFileSync(ci, "utf8"),
      encoding: "utf8",
    }),
  );
  for (const r of runs) assert.ok(!r.includes("\\n"), `literal backslash-n in a run block:\n${r}`);
  const commands = runs.join("\n").replace(/\\\n\s*/g, " ");
  assert.match(commands, /docker run [^\n]*prom\/prometheus:v3\.16\.0 check config \/cfg\/prometheus\.yml/);
  assert.match(commands, /docker run [^\n]*prom\/prometheus:v3\.16\.0 test rules dashboard\.test\.yml/);
  assert.match(commands, /docker run [^\n]*prom\/prometheus:v3\.16\.0 test rules alert-rules\.test\.yml/);
});

test("the dashboard is provisioned from the same file", () => {
  const cm = byKind("ConfigMap").find((m) => Object.keys(m.data ?? {}).includes("contentcollab.json"));
  assert.ok(cm, "dashboard ConfigMap missing");
  assert.deepEqual(JSON.parse(cm.data["contentcollab.json"]), dashboard);
});
