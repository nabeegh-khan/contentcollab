# Report figures: where each element comes from

Four figures for the final README and report (#200), drawn by hand as SVG from `main` on 2 December 2026. Text is text (system font stack), so the SVGs stay editable and searchable. The PNGs are rendered at 2x in headless Chrome after a layout check of every figure, which refuses to render if a text is under 18 units, two texts overlap, a text leaves its box, or an arrow or icon runs through a text. Colours follow `architecture.svg`: orange traffic entry, green application, blue state, purple monitoring, grey outside the cluster.

`architecture.svg` and `architecture-slide.svg` are unchanged; the proposal links them.

## 1. `cluster-architecture.svg` / `.png`: the system as deployed

| Element | Source |
|---|---|
| Browser over HTTPS through a DigitalOcean load balancer | `k8s/doks/gateway.yaml:22` (HTTPS listener); `scripts/cluster-up.sh` header (load balancer) |
| Gateway: NGINX Gateway Fabric, HTTPS :443, TLS from cert-manager with Let's Encrypt | `scripts/cluster-up.sh:23-24`; `k8s/doks/gateway.yaml:12`, `:22-23`; `k8s/doks/cluster-issuer.yaml` |
| Routes `/api`, `/socket.io`, `/health` to api; `/` to web; `/grafana` to Grafana | `k8s/doks/gateway.yaml:42`, `:45`, `:48`, `:70`, `:93` |
| api: HPA 2 to 5 at 70% CPU | `k8s/base/api.yaml:106`, `:114-115`, `:122` |
| api: PDB at least 1 available | `k8s/base/api.yaml:126`, `:130` |
| api: `maxUnavailable: 0`, spread over the nodes | `k8s/base/api.yaml:30`, `:55` |
| web: 2 replicas serving the built React app | `k8s/base/web.yaml:19`; `web/Dockerfile:14-16` |
| worker: 1 replica, BullMQ consumer; nothing in the api enqueues a job yet, so the queue is empty | `k8s/base/worker.yaml:8`; `worker/src/worker.ts:29`; no BullMQ producer anywhere in `api/src` (searched 2 Dec), as D33 and D39 say |
| PostgreSQL 18 as a CloudNativePG cluster: pg-1 and pg-2, 5 GiB each on `do-block-storage-retain`; the app uses `pg-rw` | `k8s/base/postgres-ha.yaml`; `k8s/doks/postgres-ha-storage-patch.yaml`; `docs/evidence/2026-12-04-cluster-read.txt` |
| Retain on the live volume, set by `scripts/pv-retain.sh` (the storage class reclaims with Delete, so a rebuilt cluster would start at Delete) | `scripts/pv-retain.sh:28`; `docs/evidence/2026-11-23-retain.txt:6` (set); `docs/evidence/2026-11-25-ops-read.txt` (read back as Retain); `k8s/README.md:79` (the class default, Delete) |
| Redis 8, no volume, Socket.IO adapter and the (empty) BullMQ queue | `k8s/base/redis.yaml:1-2`, `:29`; `api/src/lib/socket.ts:36`; `worker/src/queue.ts:8` |
| db-backup CronJob, 03:00 America/Toronto, `pg_dump` then copy to Spaces | `k8s/base/backup.yaml:12-13`, `:42`, `:88` |
| db-migrate Job on each deploy, before the apply | `k8s/doks/migrate-job.yaml:6`; `.github/workflows/deploy.yml:108-116` |
| Namespaces `contentcollab` and `observability` | `k8s/doks/kustomization.yaml:6`; `k8s/observability/kustomization.yaml:7` |
| Prometheus 3 scraping api, kubelet and kube-state-metrics | `k8s/observability/prometheus/prometheus.yaml:77`; `prometheus.yml:18`, `:39`, `:57`, `:78` |
| Grafana 13, embedded in the Operations page | `k8s/observability/grafana/grafana.yaml:47`; `web/src/ops/GrafanaEmbed.jsx`; D37 |
| kube-state-metrics | `k8s/observability/kube-state-metrics.yaml:69` |
| Cluster in nyc3, Kubernetes 1.37, 2 nodes | `scripts/cluster-up.sh:15`; `docs/evidence/2026-11-22-cluster-check.txt:11-14` |
| Spaces bucket in TOR1: uploaded files and the nightly dumps | `k8s/base/configmap.yaml:16-17`; `api/src/lib/storage.ts`; `k8s/base/backup.yaml:88` |
| DO Function `compare/diff` in nyc1, 2 s timeout, the api diffs itself otherwise | D39 (`docs/ARCHITECTURE.md:805`, `:827`); `api/src/lib/functionDiff.ts:34` |
| GitHub Actions: checks, build of api, web and worker, migrate Job, apply, wait, undo on failure; images to GHCR tagged with the SHA and `latest` | `.github/workflows/deploy.yml:40-41`, `:55-56`, `:108-116` (migrate), `:129-134` (pin and apply), `:163`, `:257`; `docs/evidence/2026-11-23-rollback.txt` |

Updated 4 December 2026: the PostgreSQL box now shows the CloudNativePG cluster live since 3 December (pg-1 and pg-2, a 5 GiB Retain volume each, the app on `pg-rw`; `k8s/base/postgres-ha.yaml`, `k8s/doks/postgres-ha-storage-patch.yaml`, #205, D43), and the header the node pool's autoscaling range, 2 to 3 (`docs/evidence/2026-12-04-cluster-read.txt`). The api-to-Function arrow is dashed: the call happens only when `FUNCTION_DIFF_URL` and `FUNCTION_AUTH_TOKEN` are set in `app-secrets`; a call from the api pods has not been recorded in `docs/evidence/`. Nothing in the api enqueues BullMQ jobs yet (D33, D39), and the figure says so.

Running but not drawn, to keep the figure to the application: the NGINX Gateway Fabric controller (namespace `nginx-gateway`) and cert-manager (its own namespace), whose work appears in the Gateway box; metrics-server, which the HPA reads; DigitalOcean's own `kube-system` pods (Cilium, CSI driver, node agent); the optional Datadog agent of `scripts/cluster-up.sh`, unused since D19. The node pool range and node count are the 4 December reading (`docs/evidence/2026-12-04-cluster-read.txt`).

## 2. `request-path.svg` / `.png`: how a live comment reaches a socket on another api pod

| Element | Source |
|---|---|
| POST `/documents/:documentId/versions/:versionId/comments` under `/api/v1` | `api/src/routes/comments.ts:163-164` |
| Row committed, then `comment:created` emitted to room `version:<id>`, then 201 | `api/src/routes/comments.ts:266`, `:267`, `:276`; `api/src/lib/realtime.ts:17` |
| Sockets join `version:<id>`; Redis adapter between pods | `api/src/lib/socket.ts:115`, `:36` |
| `/socket.io` through the Gateway | `k8s/doks/gateway.yaml:45` |
| 0 to 13 ms, 3 of 3 runs, 25 Nov, with its condition | `docs/evidence/2026-11-25-recovery.txt`, section "Realtime across pods" |
| 57 and 58 ms through the public Gateway, 28 Nov | `docs/evidence/2026-11-28-demo-path.txt`, check A5 of runs 1 and 2 |

User A and user B are roles in the drawing. Only the 25 Nov runs prove two different pods; the 28 Nov runs through the Gateway did not record which pod held each socket, hence the title. The 25 Nov runs used one admin account with a socket on each api pod (port-forward); the 28 Nov runs went from the admin to the reviewer account through the Gateway.

## 3. `failure-recovery.svg` / `.png`: database pod restart and what survives

| Element | Source |
|---|---|
| Run 2 on 28 Nov: page message at 0.5 s, first failed `/health` at 1 s, last failed poll 11 s, 200 again at 12 s, new pod ready at age 14 s when read | `docs/evidence/2026-11-28-demo-path.txt`, run 2, B5 to B7, and section 6 item 2 |
| Run 1: 200 again at 20 s, pod 3.9 days old; claim `data-postgres-0` Bound, 5 GiB on the screen | same file, run 1, B6 and B7 |
| Marker comment and the 92-byte file intact after the restart | same file, B8 of both runs |
| 20 Nov: marker survived pod delete, api restart, scale to 0 and back, node drain (4 of 4) | `docs/evidence/2026-11-20-restart-test-drain.txt` |
| PostgreSQL rows survive a pod restart: the StatefulSet mounts the same volume again | `k8s/base/postgres.yaml:15`, `:81`; `docs/evidence/2026-11-20-restart-test-drain.txt` |
| Spaces files survive; nightly dump kept there | `k8s/base/configmap.yaml:17`; `k8s/base/backup.yaml:88` |
| Redis has no volume; adapter events and queued jobs are not kept; the queue is empty today (no producer, D39) | `k8s/base/redis.yaml:1-2`; `api/src/lib/socket.ts:36` |

The timing is n = 2 (12 s and 20 s). A Redis restart was not drilled; the right-hand panel says so.

## Changes of 2 December 2026 (evening)

- Figure 1: the two worker nodes drawn as a strip inside the cluster, with the api spread rule (`k8s/base/api.yaml:53-56`: `topologySpreadConstraints`, `maxSkew: 1`, `topologyKey: kubernetes.io/hostname`, `whenUnsatisfiable: ScheduleAnyway`). ScheduleAnyway makes the spread a preference, so the figure shows api pods on both nodes and no fixed count per node. Grafana now reads "dashboards, embedded in the Operations page".
- Figure 2: the Steps box removed (the numbered arrows carry the steps); canvas narrowed to 1300.
- Figure 3 (failure and recovery): the "Other runs" box removed (run 1 at 20 s and the 20 Nov marker-row test stay in this file and the evidence); the after-restart checks cut to three lines; the provenance line replaced by the tag "not drilled".

## 4. `autoscaling.svg` / `.png`: api scales from 2 to 5 replicas under load

| Element | Source |
|---|---|
| Run shown: 25 Nov 2026, steps 50 then 150 req/s, 150 s each, load from a little after 14:56:28 to 15:01:51 UTC | `docs/evidence/2026-11-25-load-hpa.txt` lines 1-4 (`STEPS=50,150 STEP_SECONDS=150`) |
| 2 to 3 at 14:57:13, 3 to 5 at 14:59:43, 5 to 2 at 15:05:14 (HPA events) | `docs/evidence/2026-11-25-load-hpa.txt` "Replicas" section; `docs/loadtest/2026-11-25T15-01-51-324Z-scaling.csv` (events 14:57:13, 14:59:43) |
| Back to 2 replicas 3 min 23 s after the load stopped | same file, "after load" line |
| Step boundary drawn at the midpoint of the load window; no exact boundary time is recorded, so none is printed | `scripts/loadtest.mjs` (steps run back to back, `STEP_SECONDS` each) |
| Loop: HPA target 70% CPU, min 2, max 5, on Deployment api | `k8s/base/api.yaml:106-123` |
| metrics-server supplies the CPU the HPA reads | `docs/ARCHITECTURE.md:92`; `scripts/metrics-server.sh` |
| Pods spread over both nodes (preferred) | `k8s/base/api.yaml:53-56` |
| Rollouts maxUnavailable 0; PDB minAvailable 1 | `k8s/base/api.yaml:30`, `:130` |
| Failed requests, 21 Nov run: 0 at 50 req/s, 16 (0.06%) at 150 req/s | `docs/loadtest/2026-11-21T19-12-52-177Z.csv` |
| 25 Nov run lost 72% (71.75%) at 150 req/s from a laptop, cause not proven | `docs/loadtest/2026-11-25T15-01-51-324Z.csv`; `docs/evidence/2026-11-25-load-regression.txt` |

The 21 Nov run is not drawn because its watch file (`docs/evidence/2026-11-21-hpa-watch.txt`) ends at 19:15:00 with 5 replicas and never records the return to 2; it scaled 2 to 3 at 19:09:45 and 3 to 5 at 19:10:30.

Verifier fixes, same evening (numbers below are this file's sections, not the report's figure numbers): Figure 1 header says "node pool 1 to 2" (`docs/ARCHITECTURE.md:112`) and the strip says 2 nodes were read on 22 and 25 Nov (`docs/evidence/2026-11-22-cluster-check.txt`); Figure 2 labels the two timings by path (direct to each pod, 25 Nov, `2026-11-25-recovery.txt`; through the Gateway, 28 Nov, pods not recorded, `2026-11-28-demo-path.txt` A5); the failure figure states why live events are lost: Redis Pub/Sub delivers at most once and stores nothing ([Redis Pub/Sub, delivery semantics](https://redis.io/docs/latest/develop/pubsub/#delivery-semantics), checked 2 December 2026) with `@socket.io/redis-adapter` in `api/src/lib/socket.ts:4`; the autoscaling figure: the HPA icon is no longer a warning sign, and the Deployment box notes the 5 min scale-down wait (`docs/ARCHITECTURE.md:92`, "only to the highest recommendation of the last 5 minutes").
