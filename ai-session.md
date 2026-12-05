The full log of AI-assisted work is in [docs/ai-session-full.md](docs/ai-session-full.md).

## Checking the 17 October architecture against current state (#16, #17), 21 October 2026

### Prompt

For each component in `docs/ARCHITECTURE.md` (DigitalOcean Kubernetes, ingress-nginx with cert-manager, Socket.IO with the Redis adapter across several API pods, PostgreSQL on a DigitalOcean Volume, Spaces), check the current documentation for anything retired or changed since the course material was written, say what several API replicas mean for Socket.IO, and estimate the monthly cost of the cluster on DigitalOcean.

### AI Response

ingress-nginx was retired in March 2026 with no further releases or security fixes; the Gateway API is the recommended replacement. Three options with trade-offs: the Gateway API with a maintained controller (supported path, new objects to learn), a DigitalOcean load balancer with its own certificate (fewest moving parts, path routing needs a second load balancer or a proxy), or keep ingress-nginx (most tutorials, unpatched). For Socket.IO, the Redis adapter relays broadcasts between pods but does not route connections, so a session needs affinity unless clients use WebSocket only, and the proxy idle timeout must exceed Socket.IO's 45 seconds. Cost about $46 a month for two nodes, a load balancer and a volume, control plane free.

### What Your Team Did With It

- Useful: the retirement was not known to any of us and it removed the ingress we had planned. The retirement date and the recommended replacement match the Kubernetes blog post linked in `docs/RESEARCH.md`. Incorrect: the cost of about $46 a month was low; rechecked on 4 November against DigitalOcean's pricing pages it is about US$54 for two US$18 nodes, a load balancer and Spaces, and `docs/RESEARCH.md` carries the corrected figure.
- Decision: keeping ingress-nginx was ruled out because unpatched software is not defensible in a Q&A; the two remaining options went into `docs/RESEARCH.md` and two decision issues, and the 24 October meeting chose the Gateway API (#16), recorded as decision 1 in `docs/meetings/2026-10-24.md`.

## Gateway namespace fault and its CI check (#59), 4 November 2026

### Prompt

After bring-up the Gateway had no address in the `contentcollab` namespace, though every pod was running. Why, and how do we stop it happening again?

### AI Response

The Gateway and HTTPRoute were in `default`: a kustomization's `namespace` field covers only that kustomization's resources, and the DigitalOcean overlay adds the Gateway without setting one. Set the namespace in the overlay, add a CI step that fails when any rendered object other than the Namespace falls outside `contentcollab`, push the check before the fix so it can be seen failing, then move the live objects by creating them in `contentcollab` before deleting the copies in `default`.

### What Your Team Did With It

- Checked against the sources: Kustomize's `namespace` reference, the GitHub runner image list (yq preinstalled) and the NGINX Gateway Fabric v2.8.0 chart values, which is also where product telemetry, failing on every run, was turned off. The first two are cited with the date checked in the incident entry in `docs/BUILD_LOG.md`.
- Tested: CI failed on the check alone, naming `Gateway/contentcollab` (run 41903297929), and passed with the fix (run 41903563958). Recorded in `docs/BUILD_LOG.md`.

## The autoscaler that could not read CPU (#69), 6 November 2026

### Prompt

Before running the load test on DigitalOcean I checked the HPA, and it showed `cpu: <unknown>`. My approach: record the cause and the fix in the architecture first, put the install in a pinned script rather than a dashboard click, and make the load test refuse to run while the autoscaler is blind, with a test written before the code. How should metrics-server be installed on DOKS, and how do we tell from the HPA's status that it is really reading CPU?

### AI Response

Install the upstream metrics-server chart at a pinned version, with the same two replicas and verified kubelet TLS that DigitalOcean's own Marketplace stack uses. Treat the HPA as ready only when its AbleToScale and ScalingActive conditions are True and a CPU utilization is reported. Build the test fixture from the live status, and have the load test stop on a real kubectl error but continue with a warning when no cluster is reachable.

### What Your Team Did With It

- Checked against the sources: DigitalOcean's HPA guide, the chart's Chart.yaml at tag 3.14.0 and DigitalOcean's Marketplace stack, which installs the same chart unpinned. They are cited with the date checked in the entry "The autoscaler could not read CPU (#69, PR #72)" in `docs/BUILD_LOG.md`.
- Tested: the readiness test failed in CI before the module existed (run 42296688552) and passed after it (run 42297775626); the module is `scripts/hpa-ready.mjs` and the install is `scripts/metrics-server.sh`. Before the install, the check reported `FailedGetResourceMetric` on the live cluster and the load test refused to start; after it the autoscaler read `cpu: 10%/70%` (entry "metrics-server installed; first stepped load test (#69, PR #72)" in `docs/BUILD_LOG.md`).
- An independent review caught that `--atomic` is deprecated in Helm 4, that PowerShell's `bash` is WSL rather than Git Bash, and that any kubectl failure let the load test continue. All three were fixed in PR #72. Once installed, kubelet TLS worked on DOKS without the insecure flag (same `docs/BUILD_LOG.md` entry).

## Spreading the API replicas across nodes (#69), 6 November 2026

### Prompt

The proposal says the API runs two replicas on two nodes for high availability, but on 4 November they landed on different nodes only by chance. My approach: state the rule in the architecture first, add a CI check that fails on the current manifests, then add the rule to the API Deployment, so the check shows it working. Which Kubernetes mechanism fits a Deployment that the autoscaler takes from two to five replicas on two nodes, and how do I check for it in CI?

### AI Response

Use a topology spread constraint on `kubernetes.io/hostname` with `maxSkew: 1` rather than required pod anti-affinity, which allows only one pod per node and would leave extra replicas and the rolling-update surge pod Pending. Prefer `ScheduleAnyway`, and add `matchLabelKeys: [pod-template-hash]` so each rollout revision spreads on its own. In CI, render both overlays and assert the constraint with yq. The first draft gave two wrong reasons. It said the scheduler's default allows a skew of 3, and that `ScheduleAnyway` was needed for single-node minikube.

### What Your Team Did With It

- Checked against the sources: the Kubernetes topology spread and node assignment pages, live on 6 November, cited in the entry "API replicas spread across nodes (#69, PR #78)" in `docs/BUILD_LOG.md`. The default spread does not score nodes missing a zone label, and `kubectl get nodes` showed our nodes have none, so the real reason is stronger than the first draft's. The `ScheduleAnyway` reason was corrected to a drained or lost node, because with one node the skew is zero either way.
- Tested: the check, a step in `.github/workflows/ci.yml`, was pushed first and failed in CI (run 42286395192); with the constraint it passed (run 42287294841). An independent review also made the check assert `ScheduleAnyway` and the hash, which it had let slip.
- Left open in the pull request (PR #78): `ScheduleAnyway` is a preference, and spreading is not rebalanced after a scale-down.

## Adding support for reverted document versions (#137), 19 November 2026

### Prompt

While working on the reverted document versions migration, Jyotiraditya wanted to understand how to track which version a document was reverted from and how checksum uniqueness should work when reverted versions reused an existing checksum. He used AI to understand the database concepts and explore possible approaches, including partial unique indexes and rollback migrations.

### AI Response

AI explained how a nullable self-referencing foreign key could link a reverted version to another row in `document_versions`. It also suggested using a partial unique index so that checksum uniqueness applied only to versions where `reverted_from IS NULL`. This helped clarify how the database could distinguish normal versions from reverted versions.

### What Your Team Did With It

- Used the suggestions as a starting point and adapted the migration to fit the existing database schema and project requirements.
- Added a nullable `reverted_from` column with a self-referencing foreign key to `document_versions(id)`.
- Replaced the original full checksum uniqueness constraint with a partial unique index on `(document_id, checksum)` where `reverted_from IS NULL`, allowing reverted versions to reuse an existing checksum.
- Added a down migration to restore the original constraint and updated the schema contract and regression tests.
- Verified the migration by running `up → down → up` against PostgreSQL and ran `npm test` successfully.
- Review identified two limitations: the rollback could fail if reverted rows already existed, and the foreign key did not prevent a version from referencing a version belonging to another document. These remained non-blocking review notes.