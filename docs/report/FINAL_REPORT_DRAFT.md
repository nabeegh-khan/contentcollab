# ContentCollab: final report draft (22 November 2026, full draft of Nabeegh's sections 2 December)

Draft of the `README.md` the course asks for by Sat 5 Dec (handout, "Final Project Deliverable", read on the live course page on 2 December 2026: the section list and the 5000-word cap match). This is the full draft: it is over the cap on purpose, and the cut to 5000 words happens on Fri 4 Dec by removing whole rows and bullets, not by rewriting. Everything below comes from the repository record (`docs/ARCHITECTURE.md` decisions D1 to D44, `docs/BUILD_LOG.md`, `docs/evidence/`, merged pull requests). `[TODO: owner]` marks a part that needs that person's own words, a screenshot or a fact only they have. Links and image paths are written for the final `README.md` at the repository root, so from this file in `docs/report/` they do not resolve; the three figures under `docs/img/` come from a separate task. When this draft moves into `README.md`, delete this paragraph and the final section.

## Team Information

| Name | Student number | Email | GitHub |
|------|----------------|-------|--------|
| Milton Wang | 1009114192 | milt.wang@mail.utoronto.ca | @MWang-max |
| Jyotiraditya Kale | 1013397370 | jyotiraditya.kale@mail.utoronto.ca | @Jyotiraditya7 |
| Yiqing (Eyrika) Liu | 1008052580 | eyrika.liu@mail.utoronto.ca | @Oct31yrika |
| Nabeegh Khan | 1001388152 | nabeegh.khan@mail.utoronto.ca | @nabeegh-khan |

(From the current `README.md`. `[TODO: each member]` confirm the email is the preferred, active one.)

## Motivation

 Reviewing a document with remote colleagues usually means attachments in email threads, where comments and versions drift apart. ContentCollab keeps one document, its versions and the discussion about a specific version in one place. The cloud problem is what makes it a course project: comments must reach everyone looking at that version, including people connected to different servers; data must survive a restart; and the service must stay up when a server dies or load grows (`docs/ARCHITECTURE.md` D4, D10, D14). 

 Rather than implementing complex concurrency control for live co-editing, ContentCollab focuses on collaborative review. Existing alternatives present notable limitations: office suites (e.g., Google Workspace) alter original PDF layouts upon conversion, whereas branch-based platforms (e.g., GitHub) support line-by-line rather than spatial review. While vendor-hosted tools like Adobe Acrobat's shared review and Hypothesis enable concurrent, page-level PDF annotation, they lack organizational self-hosting. ContentCollab delivers this real-time review workflow as a team-controlled, observable deployment on managed cloud infrastructure, integrating file versioning, role-scoped access control, and spatially anchored page comments.

## Objectives

What we set out to build, from the proposal and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) D5:

1. **A review workflow for one document.** Upload it as a version, share it with a role, comment and mention, and see new comments live without a refresh (D3, D4).
2. **A stateful system on managed Kubernetes.** Containerized services, PostgreSQL on a persistent block volume and files in object storage, with every required course technology carrying a real part of the product (D1, D2).
3. **Four advanced features, each shown on the live system.** Security, CI/CD, real-time updates, and auto-scaling with high availability (D5). A fifth, a serverless function, was added for the final deliverable (D39).
4. **Monitoring an operator can read at a glance.** The cluster, the database and the alerts are shown inside the product, not only in `kubectl` (D19, D31, D35).
5. **Evidence for every claim.** Each live check is kept as a raw file in [`docs/evidence/`](docs/evidence/), and each decision is recorded with the option it beat.

Out of scope on purpose: live co-editing and track changes. They need a CRDT or operational-transform engine and are a different product (D3).

## Technical Stack

![Cluster architecture of ContentCollab on DigitalOcean Kubernetes: the Gateway, web, api and worker pods, Redis, PostgreSQL on a block volume, Spaces, the serverless function, monitoring, the CI/CD deploy and the two worker nodes the api pods spread over](https://github.com/nabeegh-khan/contentcollab/raw/main/docs/img/cluster-architecture.png)

*Figure 1. The deployed system: what runs in the cluster, what runs outside it, and which arrows carry traffic, data, deploys and metrics.*

| Layer | Choice | Decision |
|-------|--------|----------|
| Orchestration | **Kubernetes** on DigitalOcean (DOKS), region NYC3, two `s-2vcpu-4gb` nodes; one Kustomize base with `minikube` and `doks` overlays (`k8s/`) | D1, D13 |
| Containers | Docker images for api, web and worker, built by CI, tagged with the commit SHA and pushed to GitHub's registry; Docker Compose for local runs | D7, D25 |
| API | Node.js 24, TypeScript, Express and Socket.IO; stateless, so any pod can serve any request | D10 |
| Web client | React built by Vite, served as static files by an unprivileged nginx container (uid 101) | D8, D27 |
| Worker | Node.js on a BullMQ queue in Redis, for work kept off the request path | D9, D21 |
| Database | PostgreSQL 18 as a StatefulSet on a 5 GiB DigitalOcean block volume with the Retain policy; a nightly `pg_dump` CronJob to Spaces | D2, D15, D30 |
| Files | DigitalOcean Spaces (S3-compatible), so every API replica sees the same files | D2 |
| Real-time | Socket.IO with the Redis adapter (Redis 8), so an event on one API pod reaches viewers on the others | D4, D12 |
| Traffic | Gateway API with NGINX Gateway Fabric 2.9.0, cert-manager and Let's Encrypt, HTTPS on `contentcollab.app` | D11, D13, D29 |
| Scaling and availability | HorizontalPodAutoscaler (2 to 5 API pods at 70% CPU) on metrics-server, a PodDisruptionBudget, rolling updates with no unavailable pod, a 10 s pre-stop drain, a spread rule across nodes | D5, D14 |
| Serverless | One DigitalOcean Function, `compare/diff`, with the in-API diff as the fallback | D39 |
| CI/CD | GitHub Actions: checks on every pull request; on merge, images, a migration Job, the rollout, a smoke check, and an undo of what the run changed if it fails | D20, D24, D25 |
| Monitoring | Prometheus, kube-state-metrics and Grafana in an `observability` namespace; `/metrics` and JSON request logs from the API; the Operations page; DigitalOcean metrics and three alert policies | D16, D19, D31, D35 |

**Why Kubernetes and not Docker Swarm (D1).** Two committed features decided it. Auto-scaling needs an autoscaler, and Swarm has none: `docker service scale` is manual. The database needs a volume that follows its pod: on DOKS a PersistentVolumeClaim reattaches the block volume on whichever node runs PostgreSQL, while a Swarm named volume lives on one node and pins the service to it. We measured both. The autoscaler took the API from 2 to 5 pods under load ([`2026-11-21-hpa-watch.txt`](docs/evidence/2026-11-21-hpa-watch.txt)), and a node drain moved PostgreSQL to the other node with its data ([`2026-11-20-restart-test-drain.txt`](docs/evidence/2026-11-20-restart-test-drain.txt)). The cost is more objects to get right, so CI renders both overlays and checks every object against the Kubernetes schemas, and the manifests run on minikube before DOKS.

**Constraints of this project that shaped the stack.**

- **Region.** DigitalOcean's Toronto region refused every node size we requested for lack of capacity, so the cluster runs in NYC3. The Spaces bucket stayed in Toronto, so file traffic crosses regions (D13).
- **Traffic entry.** ingress-nginx was retired in March 2026 and gets no security fixes, so traffic enters through the Gateway API (D11). The Gateway's default body limit is nginx's 1 MiB, which would refuse uploads the API accepts, so one policy raises it to the API's 50 MiB; a 2 MiB file then went up and came back identical through the live Gateway ([`2026-11-21-gateway-body-limit-check.txt`](docs/evidence/2026-11-21-gateway-body-limit-check.txt), D29).
- **A blind autoscaler.** DOKS ships no metrics-server, so the autoscaler first read `cpu: <unknown>` and could not scale. A pinned install fixed it, and the load test now refuses to start while the autoscaler cannot read CPU, so a run without scaling cannot be mistaken for a scaling limit (D5).
- **Memory.** The first nodes had 2 GB each, and a Datadog agent would not fit beside the app. The cluster was rebuilt on 4 GB nodes, and the Lecture 10 stack (Prometheus and Grafana) runs in the cluster instead (D17 to D19).

### Trade-offs we measured, and what would change each choice (#183)

Each row is one decision record in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). A number is given only where it was measured on our system or read from the provider's price page.

| Choice | Alternative | Measured evidence | Limitation | What would change it |
|---|---|---|---|---|
| PostgreSQL as a StatefulSet on a block volume (D2, D15) | DigitalOcean's managed PostgreSQL | The volume costs about US$0.02 a day ([`COST_PLAN.md`](docs/COST_PLAN.md)); the smallest managed PostgreSQL is US$15.15 a month (DigitalOcean pricing page, read 28 November 2026). The data survived a pod delete, a scale to 0 and back, and a node drain ([drain test](docs/evidence/2026-11-20-restart-test-drain.txt)). The course does not count a managed database as persistent storage | One copy: a restart pauses the site for 12 to 20 s ([demo path](docs/evidence/2026-11-28-demo-path.txt)), and a lost volume means restoring the nightly dump. A second copy that takes over by itself (CloudNativePG) is in review: in a CI test on kind the copy answered reads within 2.7 s and accepted writes within 3.6 s of a deleted primary pod, once its shutdown wait was set to 0 (183 s before). A lost node and a run on DOKS were not measured ([`2026-12-01-db-failover-ci.txt`](docs/evidence/2026-12-01-db-failover-ci.txt), #205) | A need for automatic failover or point-in-time recovery without running an operator ourselves |
| Retain reclaim policy on the database volume (D30, #104) | The default, Delete | The bound volume reads Retain ([`2026-11-23-retain.txt`](docs/evidence/2026-11-23-retain.txt)). No claim was deleted to test it, so "the volume outlives its claim" rests on the Kubernetes documentation | The manifest keeps the default class, because a StatefulSet's claim template cannot change in place; a rebuilt cluster needs `scripts/pv-retain.sh` again | Short-lived test clusters, where a kept volume is a cost nobody remembers to delete |
| Redis adapter for live updates (D4, D12) | One API replica, or clients polling for new comments | A comment reached sockets opened directly on two different API pods 0 to 13 ms after the post, 3 of 3 runs ([`2026-11-25-recovery.txt`](docs/evidence/2026-11-25-recovery.txt)); through the public site the second user's event came 57 and 58 ms after the post ([demo path](docs/evidence/2026-11-28-demo-path.txt)) | Without the adapter: not measured, because it means switching it off in production. Every event passes through one Redis pod | A single API replica, where the adapter adds a dependency and reaches no one new |
| Autoscaling at 70% CPU, 2 to 5 pods (D14) | A 50% target, or a fixed replica count | 2 to 3 to 5 pods under load and back to 2 about 3.4 minutes after it stopped, with no API pod restart seen ([`2026-11-25-load-hpa.txt`](docs/evidence/2026-11-25-load-hpa.txt)); on 21 November, 0 failed requests at 50 req/s and 16 (0.06%) at 150 req/s, all within one second while the pod set changed (D14, [`docs/loadtest/`](docs/loadtest/)) | The 50% target was not measured (it changes production). One later run from a laptop failed 72% of its requests at 150 req/s; a load generator inside the cluster served 150 of 150 req/s with no errors (one sample), so the most likely cause is the laptop's network path, not proven ([`2026-11-25-load-regression.txt`](docs/evidence/2026-11-25-load-regression.txt)) | Latency targets tighter than the p95 we measured, which a lower target buys with more pods and node cost |
| Gateway API with NGINX Gateway Fabric (D11, D29) | ingress-nginx (retired), or one DigitalOcean load balancer per service | One load balancer serves the site, the API, the WebSocket path and Grafana; uploads up to 50 MiB pass ([body limit check](docs/evidence/2026-11-21-gateway-body-limit-check.txt)); version 2.9.0 fixed two HTTP/2 CVEs in nginx | One Gateway pod with no CPU request; on a saturated node one failed connection marked the API unavailable for 10 s and produced 262 errors ([`2026-11-25-load-regression.txt`](docs/evidence/2026-11-25-load-regression.txt)). Found and not changed | Traffic that needs a second Gateway replica, or a guaranteed CPU share for it |
| Line diff as a serverless function (D39) | The same diff in the worker pod or the API pod | 17 to 18 ms warm and 40 ms cold inside the function, against 297 ms median in the worker pod (100m CPU request). From Toronto a warm call takes 145 to 290 ms and a cold one 1.4 to 2.0 s with the network. The free 90,000 GiB-seconds a month cover about 3.6 million calls ([`2026-11-25-serverless-function.txt`](docs/evidence/2026-11-25-serverless-function.txt)) | A cold call can exceed the API's 2 s limit and then falls back to the in-API diff. The call from an API pod inside the cluster was not measured | Diffs on every page view, or a function region far from the cluster, where cold starts and the network cost more than the pod's CPU |
| Prometheus and Grafana in the cluster (D19) | A Datadog agent (D17, D18) | The agent asked for 400m CPU and 768 MiB, against 2 GiB for all pods on the first nodes, so it did not fit. On the 4 GB nodes Prometheus reads 8 of 8 targets ([`2026-11-22-cluster-check.txt`](docs/evidence/2026-11-22-cluster-check.txt)) | The kubelet's volume statistics are not scraped, so database disk used and node disk show "not measured" (#202). Alert e-mail delivery is untested | Logs that must outlive the pod that wrote them, which a hosted service keeps and our setup does not |

## Features

Everything in this section is merged and deployed unless it says "in review".

### What a user can do

- **Sign-in and roles.** Registration and login with bcrypt-hashed passwords and signed tokens. Four roles (Owner, Editor, Commenter, Viewer) are checked by middleware before each action (PR #111).
- **Documents and versions.** The Documents page lists and uploads documents (PR #165). A drop zone takes several files at once, each with its own progress and result, and short notices report state changes (PR #193, D40). Uploading to an existing document adds a version; the versions panel lists, downloads and reverts them (PRs #116, #154). A PDF or image version is shown in the page (PR #91).
- **Compare two versions.** For text and Markdown, a line diff with added and removed counts, computed by the serverless function with the API as the fallback (PRs #172, #188; D33, D39).
- **Sharing.** With a named user and a role, or by a link with an expiry (PR #114); a share form on each document the user owns (PR #146).
- **Comments.** Threads, replies, resolve and @-mentions, live for everyone viewing the same version (PRs #135, #136, #144, #167; D28). Pins are stored but not drawn.

![Path of a live comment: the browser posts through the Gateway to one API pod, the row is stored in PostgreSQL, the event crosses Redis to another API pod and reaches the second browser](https://github.com/nabeegh-khan/contentcollab/raw/main/docs/img/request-path.png)

*Figure 2. A comment posted through one API pod is stored in PostgreSQL and reaches a viewer connected to another pod through the Redis adapter.*

### The Operations page

The admin's `#/ops` page shows inside the product what `kubectl` and Grafana would show, so the live demo and an operator never need a terminal (D31). Four health lines open the page (containers, replicas ready of desired, traffic, database disk), each a word and a shape, never colour alone: OK, Check or Not measured (D35). One action bar holds "Restart the database pod", "Restart an API pod" and the Grafana link; a restart asks for confirmation, is limited to admins and to one a minute, and appears in Recent events (D31, D36). Below come the cards, most important first: Workloads (what `kubectl get` shows, in plain words, D44), Containers by node, Recent events, PostgreSQL (connections against the limit, commits and rollbacks, size and the longest query, D41), Storage (the claim, its Retain policy and the last nightly backup), the autoscaler, nodes, the latest requests, traffic, the serverless function's recent calls, alerts, the job queue, per-pod CPU and memory charts, and active sessions summed across API replicas (D38). The Grafana dashboard is embedded at the bottom (D37). The API reads all of this with read-only permissions, and a source that fails shows its reason instead of an empty card (D35).

### Core course requirements

| Requirement | How we meet it | A challenge specific to this project, and how we handled and checked it | Evidence |
|---|---|---|---|
| Docker and Docker Compose | api, web and worker images; `compose.yaml` runs them with PostgreSQL and Redis, healthchecks on every service, and the migrations as a one-shot service that must finish before the API starts | The image CI built for a commit is the one deployed, tagged with that commit; the web image runs as the unprivileged nginx user, checked on the live cluster (`id -u` printed 101) | D7, D27; [`2026-11-23-cloud-test.txt`](docs/evidence/2026-11-23-cloud-test.txt) |
| PostgreSQL with persistent storage | PostgreSQL 18 as a StatefulSet on a 5 GiB block volume with the Retain policy; files in Spaces; a nightly dump to Spaces | Files cannot live on a pod's disk when several replicas serve them, so they go to Spaces (D2). A volume is not a backup, so a nightly `pg_dump` runs, and a restore into a scratch database matched all 11 tables' row counts. The first restart test crashed both API pods: an idle connection's error had no listener, so it is now logged, not fatal (D26). The restart test writes a marker row and reads it after each event | [`2026-11-20-restart-test-drain.txt`](docs/evidence/2026-11-20-restart-test-drain.txt), [`2026-11-25-backup-restore.txt`](docs/evidence/2026-11-25-backup-restore.txt); D15, D26, D30 |
| Orchestration | Deployments behind Services, the autoscaler, a PodDisruptionBudget, rolling updates, a Gateway, two nodes | Migrations run as a Job before each rollout, and CI refuses a migration that would break the release still serving during the rollout (expand first, contract a release later). A spread rule keeps API pods on both nodes, because the default spread scores nothing on nodes without a zone label, and ours have none | D5, D14, D20, D24; [`ci-cd.md`](docs/evidence/ci-cd.md) |
| Monitoring | DigitalOcean metrics and three alert policies (CPU, memory and disk above 80%; applied, but firing and e-mail delivery untested); Prometheus, kube-state-metrics and Grafana; `/metrics` and JSON logs; the Operations page | The request log on the Operations page was empty for days: the Kubernetes API answered 406 to one request header and the code dropped every failed read. A source whose reads fail now shows as an error with its reason. The alerts table has a test that fails if it drifts from the alert script | D19, D35; [`2026-11-22-do-alerts.txt`](docs/evidence/2026-11-22-do-alerts.txt), [`2026-11-25-ops-read.txt`](docs/evidence/2026-11-25-ops-read.txt) |

### Advanced features

| Feature | What it is | How it fits the system | Evidence |
|---|---|---|---|
| Security | bcrypt passwords, signed tokens, a role check before every action, share links with an expiry, HTTPS at the Gateway, keys only in Kubernetes Secrets, a non-root web image, an admin-only restart drill | The deploy pipeline holds no cluster file: it asks DigitalOcean for credentials that expire after 600 s (D13). Nothing sensitive is in an image or the repository | PRs #111, #114, #145, #164; D13, D29 |
| CI/CD | Tests gate every merge; images pinned to the commit; a migration Job before each rollout; a failed rollout is undone, and only what that run changed | The version in production is always known, and a bad release does not stay. We proved it live: a deliberately broken web config failed its rollout, the pipeline undid the api, web and worker rollouts, and `/health` answered 200 throughout (PRs #168, #169) | D20, D24, D25; [`2026-11-23-rollback.txt`](docs/evidence/2026-11-23-rollback.txt), [`ci-cd.md`](docs/evidence/ci-cd.md) |
| Real-time | Socket.IO over WebSocket with the Redis adapter; the web client's live-comments hook | It is why the API can be stateless and scaled: no pod holds a viewer the others cannot reach | D4, D12, D28; [`2026-11-25-recovery.txt`](docs/evidence/2026-11-25-recovery.txt), `scripts/cross-replica.mjs` |
| Auto-scaling and high availability | Autoscaler 2 to 5 pods at 70% CPU, pods spread over two nodes, rolling updates with no unavailable pod, a 10 s pre-stop drain so a pod leaves the load balancer before it stops | A rolling restart at 50 req/s inside the cluster lost 0 of 4,501 requests; through the public URL a restart lost 28 of about 6,000, and 16 requests (0.06%) failed at 150 req/s while pods were added (D14). A deleted API pod was back in 17.7 s with 29 of 29 health probes answering 200 | D14; [`2026-11-21-hpa-watch.txt`](docs/evidence/2026-11-21-hpa-watch.txt), [`2026-11-25-recovery.txt`](docs/evidence/2026-11-25-recovery.txt) |
| Serverless (added) | The version comparison's line diff as a DigitalOcean Function, called with a 2 s limit | Any failure falls back to the same diff in the API, so the user never sees it; the Operations page shows which side answered each call | D39; [`2026-11-25-serverless-function.txt`](docs/evidence/2026-11-25-serverless-function.txt) |

![Horizontal autoscaling on 25 November: api replicas go from 2 to 3 at 14:57:13 and to 5 at 14:59:43 under 50 then 150 requests a second, and back to 2 at 15:05:14; metrics-server feeds the autoscaler (70% CPU, 2 to 5), which sets the Deployment's replicas, spread over two nodes](https://github.com/nabeegh-khan/contentcollab/raw/main/docs/img/autoscaling.png)

*Figure 3. The autoscaler adds api pods as CPU passes 70% and removes them after the load stops; on 25 November the 150 req/s step from a laptop still lost 72% of requests.*

![Restarting the database pod: health checks through the Gateway fail from 1 s to 11 s and pass again at 12 s; the volume, a comment written before the restart and an uploaded file are all kept; live events and queued jobs would be lost if Redis restarted](https://github.com/nabeegh-khan/contentcollab/raw/main/docs/img/failure-recovery.png)

*Figure 4. A database pod restart, timed from the click, and what survives it.*

### Edge cases and operational concerns we handled

- **Duplicate uploads.** Uploading a file identical to the latest version is refused with 409, so a double submit does not create a version (PR #116).
- **Comparison limits.** Files over 2 MiB answer 413 and types other than text or Markdown answer 415; the web client then shows the two versions by name (D33).
- **Roles at the API.** A viewer's comment is refused with 403 and accepted once the role is raised to commenter, checked on the live site ([`2026-11-23-cloud-test.txt`](docs/evidence/2026-11-23-cloud-test.txt)).
- **Upload size at the edge.** The Gateway accepts the same 50 MiB as the API, not nginx's 1 MiB default (D29).
- **A broken release.** The pipeline undoes only the Deployments its own run changed, so a re-run or a partial rollout never rolls back past what is running (D25).
- **A database restart.** The API logs a lost connection instead of crashing (D26), readiness keeps traffic off a pod that cannot reach PostgreSQL, and the site answered again 12 and 20 s after a restart from the Operations page ([demo path](docs/evidence/2026-11-28-demo-path.txt)).
- **Quiet failures.** A data source that fails on the Operations page shows its reason, after an empty request log hid a 406 for days (D35).
- **Dependency outages (in review).** A stopped database or failing Spaces answers 503 with a plain sentence and `Retry-After`, not "Internal Server Error" (#196, D42, [`docs/FAILURE_MODES.md`](docs/FAILURE_MODES.md)).

In review, not counted as done: the second PostgreSQL copy (#205, D43), the 503 answers (#196, D42), and tags with metadata export (#194). Not built: e-mail on share and mention (#44), search, and drawn comment pins.

## User Guide

`[TODO: Milton (sign-in, live comments, #199), Jyotiraditya (Documents page, #198), Eyrika (sharing, new version, #197), Nabeegh (operations, compare); screenshots from the deployed site, in docs/img/, with alt text]`

1. **Register and sign in** at https://contentcollab.app/. `[TODO: screenshot of the sign-in page; docs/evidence/2026-11-21-ui2-signin-1920x1080.png exists]`
2. **Open a document.** After sign-in the Documents page lists the documents you can read, with your role and the time of the last change, and an Open link to the latest version; Load more shows the next 20. The same page uploads a new document (a file and an optional title; PDF, PNG, JPEG, Word, Excel, PowerPoint, text and Markdown, up to 50 MiB). The list was checked on the deployed site for both demo accounts on 22 November (`docs/evidence/2026-11-22-documents-list.txt`). Not built: search, tags and delete on this page, and a version number in the list (D28; PR #165). `[TODO: screenshot of the Documents page]`
3. **Upload a new version.** Choose a file in the versions panel; the list shows the version and a download link. `[TODO: screenshot]`
4. **Comment and mention.** Type a comment with `@Name`; everyone viewing the version sees it with no refresh, and the person mentioned gets a notice. `[TODO: screenshot of two windows; docs/evidence/2026-11-21-ui2-document-1920x1080.png exists]`
5. **Share.** On the Documents page, the Share button on a document you own fills the "Share a document" form below the list with that document. Enter the other person's email, choose viewer, commenter or editor, and press Share. The page answers "Shared with <email> as <role>." The document then appears in that person's list with that role, and the API refuses any action the role does not allow (403). `

![Screenshot of the 'Share a document' form on the live site showing email input and role selection.](docs/img/share-display.png)

6. **Operations page** (admin only), `#/ops`. Read the four health lines first: each says OK, Check or Not measured with a matching shape. "Not measured" means the series is not collected, not that it is zero. The bar under the heading holds "Restart the database pod", "Restart an API pod" and "Open Grafana for the details". A restart asks for confirmation; Recent events then shows the drill and the pod's age resets, and stored documents and comments stay the same. In two checks on the live site the site answered again 12 and 20 s after the database restart was confirmed ([demo path](docs/evidence/2026-11-28-demo-path.txt)). The Grafana dashboard is at the bottom of the page; it needs a Grafana sign-in in the same browser. `[TODO: Nabeegh, screenshots before and after a restart on the final build; docs/evidence/2026-11-28-ops-after-restart.png and 2026-11-28-ops-grafana-embed.png exist]`
7. **Compare two versions** of a text or Markdown document. In the versions panel, under "Compare versions", choose a "From version" and a "To version" and press Compare. Each changed line is marked Added or Removed, under a count of each. Picking the same version twice disables the button and says "Choose two different versions." For a file over 2 MiB, or a type other than text or Markdown, the page says why and shows the two versions by name instead of a diff. `[TODO: Nabeegh, screenshot from the live site]`

## Development Guide

The steps run top to bottom on a fresh clone. Commands are for a POSIX shell (Git Bash on Windows). Every command below is one that CI or our scripts already run.

1. **Prerequisites.** Docker with Compose, Node.js 24, git, Python 3 with PyYAML for the manifest checks (on Windows the command may be `python`), and `yq` (mikefarah, version 4) for `k8s/observability/*.test.mjs`, which runs `yq` and `kubectl`. For the cluster steps also `kubectl`, Helm, `doctl` and, for a local cluster, minikube. Node 24, PostgreSQL 18 and Redis 8 are the versions the Dockerfiles, `compose.yaml` and CI use; the cluster tools are not pinned by the repository.
2. **Clone and configure.**

   ```bash
   git clone -c core.autocrlf=false https://github.com/nabeegh-khan/contentcollab.git
   cd contentcollab
   cp .env.example .env
   ```

   `core.autocrlf=false` matters on Windows: Git for Windows defaults to CRLF, and then `format:check` reports every file and four tests in `web/src/presentationSize.test.js` fail. Run every command from Git Bash, not PowerShell; the script tests stub `curl` and `kubectl` on the `PATH` of a POSIX shell.

   `.env.example` lists every variable the services read: the API port and public host, the database and Redis connection, the worker's port and concurrency, the Spaces endpoint, region, bucket and keys, and the token signing key. Fill in the values it marks; `.env` is never committed.
- **Database and storage:** `docker compose up --build` starts the API, web, worker, PostgreSQL and Redis; migrations run before the API starts. Files go to Spaces in the cluster; locally `[TODO: Jyotiraditya, how local file storage works with PR #89]`.
3. **Run the stack locally.**

   ```bash
   docker compose up --build
   curl http://localhost:3000/health
   ```

   Expected: the `migrate` service exits after applying the migrations, the API starts only after it, and the health check answers `{"status":"ok","postgres":"ok","redis":"ok"}`. The web client is at http://localhost:8080.
4. **Run the tests.** The API tests need their own PostgreSQL and Redis:

   ```bash
   docker compose -f compose.yaml -f compose.test.yaml up -d db redis
   cd api && npm ci && PGHOST=localhost PGUSER=test PGPASSWORD=test PGDATABASE=contentcollab_test npm run migrate -- up && cd ..
   cd api && npm run typecheck && npm run lint && npm run format:check && npm test && cd ..
   cd worker && npm ci && npm run typecheck && npm run lint && npm test && cd ..
   cd web && npm ci && npm run lint && npm run format:check && npm test && cd ..
   ```

   Expected: each command exits 0 and Jest, `node --test` and Vitest report no failed tests. The manifest, workflow and script checks run without a cluster:

   ```bash
   python3 -m unittest tests.test_k8s_deploy tests.test_k8s_status_rbac tests.test_deploy_undo tests.test_gateway_body_size tests.test_grafana_route tests.test_backup_cronjob tests.test_functions_deploy -v
   node --test scripts/*.test.mjs
   node --test k8s/observability/*.test.mjs
   node scripts/migration-compat.mjs api/migrations
   kubectl kustomize k8s/doks > /dev/null
   ```

   Expected: unittest ends with `OK` and every command exits 0; the migration check fails on a migration that would break the release still serving during a rollout (D24). These are the jobs of `.github/workflows/ci.yml`, which runs them on every pull request.
5. **A local cluster (optional).** `k8s/README.md`, "Run on minikube", builds the api and worker images inside minikube (build the web image the same way, `minikube image build -t contentcollab-web:dev web`, since the overlay uses it too), creates the app Secret with `KUBE_CONTEXT=minikube scripts/app-secret.sh`, applies `kubectl apply -k k8s/minikube`, and prints the API's URL with `minikube service api -n contentcollab --url`. Opening `<url>/health` gives the same answer as step 3.
6. **The cloud cluster.** `cluster-up.sh` stops unless `KUBE_CONTEXT` names `kubectl`'s current context, and `observability-up.sh` stops unless the context is the expected one (`EXPECTED_CONTEXT`), so neither touches the wrong cluster (D32). `cluster-up.sh` also needs `k8s/base/secrets.yaml`, made from `secrets.example.yaml` and never committed.

   ```bash
   KUBE_CONTEXT=<context> LETSENCRYPT_EMAIL=<address> bash scripts/cluster-up.sh
   bash scripts/observability-up.sh
   BASE=https://contentcollab.app bash scripts/smoke.sh
   ```

   `cluster-up.sh` creates the cluster (NYC3 by default), installs the Gateway API resources, NGINX Gateway Fabric and cert-manager, applies `k8s/doks` with the image built for the newest commit on `main`. `smoke.sh` reads response bodies, not only status codes, and exits non-zero on the first failure. After that, every merge to `main` deploys through `.github/workflows/deploy.yml`.
7. **Live checks we kept as evidence.** `KUBE_CONTEXT=<context> scripts/restart-test.sh` (checks that data survives a pod delete, a restart, a scale to 0 and, with `DRAIN=1`, a node drain), `KUBE_CONTEXT=<context> bash scripts/restore-check.sh` (restores the latest dump into a scratch database and compares row counts), `BASE=https://contentcollab.app STEPS=50,150 node scripts/loadtest.mjs` (load steps while the autoscaler is watched), `EMAIL=... PASSWORD=... DOCUMENT_ID=... VERSION_ID=... node scripts/cross-replica.mjs` (checks that a comment crosses API pods) and `scripts/demo-preflight.sh` (checks the live site and seeds the demo accounts). Each prints what it checked; we saved the output in `docs/evidence/`.
8. **Credentials:** Credentials sent to TA on 3 December 2026: a password-protected archive (`.env` and `k8s/base/secrets.yaml`, with a README) to Gabriel Ona by email, and the password in a separate email.

## Deployment Information

- **Live URL:** https://contentcollab.app/ (health check: https://contentcollab.app/health). Grafana: https://contentcollab.app/grafana/ (sign-in required).
- **Where it runs:** DigitalOcean Kubernetes, region NYC3, one node pool of two `s-2vcpu-4gb` nodes that may autoscale to three ([`BUILD_LOG.md`](docs/BUILD_LOG.md), "Second node, observability and the NGINX upgrade"). Files are in a Spaces bucket in TOR1. The cluster stays up through grading ([`COST_PLAN.md`](docs/COST_PLAN.md)). `[TODO: Nabeegh, read the region and node size live on Fri 4 Dec]`
- **What runs there:** two to five API pods, two web pods, one worker, PostgreSQL, Redis, the Gateway pod, and Prometheus, kube-state-metrics and Grafana in their own namespace. The serverless function runs in DigitalOcean Functions, NYC1, the nearest region that offers it.
- **Deploys:** every merge to `main` builds the images and rolls them out as described under CI/CD; the commit that is live is the one the last successful deploy run names.

### What we checked on the live system

Each check ran against https://contentcollab.app, and its raw output is kept in `docs/evidence/`.

| What | How | Result | Evidence |
|---|---|---|---|
| The demo path works end to end | Two scripted runs: sign-in, upload, download, share, a live comment, the Operations page, the embedded Grafana, a database restart from the action bar | 14 of 14 steps in both runs. The comment reached the second user 57 and 58 ms after the post; the site answered again 12 and 20 s after the restart; the embedded dashboard showed data on five panels | [`2026-11-28-demo-path.txt`](docs/evidence/2026-11-28-demo-path.txt) |
| The Operations page data is complete | Signed in as the admin and read the API behind the page; the same call without a token | 16 of 16 checks pass (401 without a token): six workloads ready, the volume on Retain, the last nightly backup succeeded | [`2026-11-25-ops-read.txt`](docs/evidence/2026-11-25-ops-read.txt) |
| The API scales with load | `scripts/loadtest.mjs` at 50 then 150 requests a second while the autoscaler was watched | 2 to 3 to 5 pods and back to 2. The 150 req/s step from a laptop failed this time; repeating it found no code fault. On 21 November the same step lost 16 requests (0.06%) (Trade-offs table) | [`2026-11-25-load-hpa.txt`](docs/evidence/2026-11-25-load-hpa.txt), [`2026-11-25-load-regression.txt`](docs/evidence/2026-11-25-load-regression.txt) |
| A second database copy takes over on its own | CloudNativePG on the live cluster, next to the running database (the app not switched): the primary pod deleted, then the new primary read and written | Reads 3.6 s and the first write 5.1 s after the delete, nothing lost; a lost node and the app's own reconnection were not tested. The switch of the app to the second copy follows the merge of #205 | [`2026-12-03-db-failover-doks.txt`](docs/evidence/2026-12-03-db-failover-doks.txt) |
| A backup can be restored | A fresh dump from the nightly job, restored into a scratch database with `scripts/restore-check.sh` | Row counts equal in all 11 tables; the scratch database dropped; the live one only read | [`2026-11-25-backup-restore.txt`](docs/evidence/2026-11-25-backup-restore.txt) |
| The site survives a pod loss | Deleted one API pod and one web pod while `/health` was probed every second | API pod back in 17.7 s, web pod in 3.8 s, 29 of 29 probes answered 200, stored data identical | [`2026-11-25-recovery.txt`](docs/evidence/2026-11-25-recovery.txt) |
| A failed release is undone | A deliberately broken web config merged (PR #168) | The web pods never turned ready; the pipeline undid the web, api and worker rollouts; `/health` answered 200 throughout | [`2026-11-23-rollback.txt`](docs/evidence/2026-11-23-rollback.txt) |

## AI Assistance & Verification

Where AI meaningfully contributed: reading current documentation and comparing options before a decision (for example the Gateway API after the ingress-nginx retirement, D11, and the database failover options of D43), drafting Kubernetes manifests, CI steps, scripts and tests, and reviewing changes before merge. `ai-session.md` keeps representative interactions in the course format.

Eyrika used AI to compare design trade-offs and draft backend or database changes, verifying behavior against local tests and schema constraints before committing (for example, catching a conflict between the architecture rule forbidding duplicate checksums across version files and the API contract's revert-to-previous-version behavior).

One suggestion that was wrong (`ai-session.md`, "Spreading the API replicas across nodes (#69)"): the AI proposed the right mechanism, a topology spread rule across nodes, but gave two wrong reasons for it. It said the scheduler's default already allows a skew of 3, and that the soft `ScheduleAnyway` setting was needed for single-node minikube. The Kubernetes documentation and `kubectl get nodes` showed the real reason: the default spread scores nothing on nodes without a zone label, and ours have none. With one node the skew is zero either way, so we recorded the soft setting's real purpose, a drained or lost node. We wrote a CI check first, saw it fail on the old manifests, and saw it pass with the rule.

How correctness was verified: tests written before the change and seen failing (for example the Gateway namespace fault: a CI check failed on the fault alone, then passed with the fix, `ai-session.md` "Gateway namespace fault"); an independent read of each change; live checks on the cluster kept as files in `docs/evidence/` (restart tests, autoscaling run, cross-replica check); versions, flags and prices taken from the official source with the date in `docs/BUILD_LOG.md`. `[TODO: each member, one sentence on their own use of AI tools, so the section speaks for all four]`

## Individual Contributions

From merged pull requests and the issue board on 2 December (`gh pr list --state merged`: 78 by Nabeegh, 7 by Jyotiraditya, 6 by Milton, 4 by Eyrika; `git shortlog` counts differ and are not the measure: the handout assesses substance). Each member writes the final wording `[TODO: each member]`.

- **Nabeegh Khan:** the cloud side of the system and its integration. Orchestration: the DOKS cluster and its bring-up scripts with the context guard, the Kustomize base and overlays, the Gateway with HTTPS, the PostgreSQL StatefulSet with its Retain volume, nightly backup and restore check, and the autoscaler, disruption budget, drain and spread rules with the load and restart tests that measured them. CI/CD: the pull-request checks, image builds pinned to the commit, the migration Job, the expand/contract check and the undo of a failed rollout. Monitoring: Prometheus and Grafana, `/metrics`, request logs, the DigitalOcean alert policies, and the Operations page with its restart drill. The worker, the serverless function, and the web client's versions panel, comparison, share form and upload drop zone. The test harness, the live evidence, the architecture, build log and practices records, and coordination: the board, reviews of teammates' pull requests, integration of their work and the demo. Representative pull requests: #62, #72, #103, #118, #123, #140, #145, #147, #150, #157, #162, #164, #168 and #169 (the rollback proof and its revert), #170, #172, #175, #177, #179, #188, #193, #195 and #206.
- **Yiqing Liu** (`@Oct31yrika`): API: authentication and roles (2 middlewares) (#111), plus 2 shared backend middleware modules (httpError.ts, validate.ts); shares by user and link (#114); documents and versions (#116); tags and metadata export (#194); email notifications on share and mention (#210). Open follow-ups: #129, #130. Docs: proposal section 1 (#66). Testing & Review: route tests covering every HTTP response code across all the API endpoints above, along with API route contract reviews.
- **Jyotiraditya Kale** (`@Jyotiraditya7`): database schema and first migration (#88), Spaces storage module (#89), threaded comments and mentions (#135), the Socket.IO server with the Redis adapter (#136), the reverted-from migration (#137), proposal section 4 draft (#33). Client hook for live events #46 (pull request #167: approved, but it conflicts with `main` on 25 November) and review decisions #24 open. `[TODO: Jyotiraditya to check and add]`
- **Milton Wang** (`@MWang-max`): the React skeleton served by Nginx (#86), the API contract review (#85), proposal section 3 draft (#34), the project introduction (#134, #163), the presentation deck; sign-in and document list (#93: changes requested) and document view (#49, #91: draft) are open. `[TODO: Milton to check and add]`

## Lessons Learned and Concluding Remarks

Drawn from the record; `[TODO: Milton, final wording, with each member's lines]`:

- A failure that is quiet is worse than one that is loud. The Operations page's request log was empty for days because one read failed with 406 and the code dropped the error (D35). Every source now shows its error and reason.
- Click the path, not only call it. A browser run of the demo found nine layout and wording faults that the API checks had passed, among them a Grafana axis printed as 10000 percent (D36).
- Measure before claiming. Spreading pods, the drain and the disruption budget took several attempts before a rollout dropped nothing, and the remaining 16 failed requests at 150 req/s mean "reduced", not "none" (D14).
- A check that fails first is worth more than one that passes. A merge once left one test nested inside another (`docs/BUILD_LOG.md`, 22 November); since then every fault gets a check that is seen failing before the fix.
- Fit the tool to the cluster. The Datadog agent did not fit the first 2 GB nodes; the course's own Prometheus and Grafana did, after the nodes grew (D17 to D19).
- A single database pod is the limit of our availability: a restart pauses the site for 12 to 20 s. The second copy that takes over by itself is in review (#205, D43).
- Known gaps: comment pins are stored but not drawn; no search or delete on the documents page; e-mail on share and mention not built (#44); database disk used and node disk "not measured" until the kubelet's volume statistics are scraped (#202); alert e-mail delivery untested.
- Future work: the second PostgreSQL copy (#205) and the Operations page following its primary (#207); plain 503 answers during a dependency outage (#196); tags and metadata export (#194).

## Video Demo

`[TODO: team: the 2 to 5 minute video URL, in our own voices, recorded on the deployed site on Sat 5 Dec. Plan: the demo path of 28 November (sign-in, upload, share, a live comment in two windows, compare), then the Operations page with a restart and the embedded Grafana, then the pipeline undoing a failed release.]`

## Repository layout (for the submitted README)

Keep the layout section of the current `README.md`; it matches the repository.

---

## Notes for the editor (delete before submitting)

1. Word budget: the submitted README must be at most 5000 words. This draft is over on purpose; the Friday cut removes whole rows and bullets (the cut list is in the issue for the report, #200). Count the body from Team Information to Video Demo before submitting.
2. Paths: every link and image is written for `README.md` at the repository root, so from `docs/report/` they do not resolve. The three figures (`docs/img/cluster-architecture.png`, `request-path.png`, `failure-recovery.png`) come from a separate task; the old `docs/img/architecture.png` reference was replaced.
3. Stale facts in teammates' lines, for their owners to fix (comment, not edited here): Jyotiraditya's line still says PR #167 conflicts with `main` (it merged on 28 November); Milton's line still says #93 has changes requested and #91 is a draft (#93 was closed, #91 merged on 28 November). The Motivation's first-person `[TODO]` stays with Eyrika (#197).
4. `ai-session.md` was cut on 3 Dec to four entries (Gateway namespace fault, spreading the API replicas, the autoscaler that could not read CPU, the second PostgreSQL copy), the two the AI section names among them; all four are one member's. The handout asks for 2 to 4, so another member's entry would have to replace one.
5. In review, written as such: #205 (second PostgreSQL copy, D43), #196 (503 on dependency outages, D42), #194 (tags and metadata export). If any merges before Fri 4 Dec, move it from "in review" to done and add its evidence.
