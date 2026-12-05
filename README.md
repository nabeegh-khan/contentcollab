# ContentCollab

![Two people review the same document: a comment typed in one window appears in the other](docs/img/demo.gif)

## ContentCollab in 60 seconds

Remote teams review documents together, securely. Upload a PDF, image, Word, Excel, PowerPoint, text or Markdown file (up to 50 MiB). Share it by email with a role (Owner, Editor, Commenter or Viewer) or by a link that expires. Every upload becomes a new version. Collaborators comment and reply in threads and @-mention each other, and comments appear live for everyone viewing that exact version, across API pods. Two text versions can be compared line by line.

Live at https://contentcollab.app (DigitalOcean Kubernetes, two nodes). Team project for ECE1779 Introduction to Cloud Computing, University of Toronto, Fall 2026. The long version of this report is [`docs/report/FINAL_REPORT_DRAFT.md`](docs/report/FINAL_REPORT_DRAFT.md).

## Team Information

| Name | Student number | Email | GitHub |
|------|----------------|-------|--------|
| Milton Wang | 1009114192 | milt.wang@mail.utoronto.ca | @MWang-max |
| Jyotiraditya Kale | 1013397370 | jyotiraditya.kale@mail.utoronto.ca | @Jyotiraditya7 |
| Yiqing (Eyrika) Liu | 1008052580 | eyrika.liu@mail.utoronto.ca | @Oct31yrika |
| Nabeegh Khan | 1001388152 | nabeegh.khan@mail.utoronto.ca | @nabeegh-khan |

`[TODO: Nabeegh, the team confirms these are the preferred, active emails]`

## Motivation

Reviewing a document with remote colleagues can mean attachments in email threads, where comments and versions drift apart. ContentCollab keeps one document, its versions and the discussion about a specific version in one place. The cloud problem is what makes it a course project: comments must reach everyone looking at that version, including people connected to different servers; data must survive a restart; and the service must stay up when a server dies or load grows (`docs/ARCHITECTURE.md` D4, D10, D14).

Rather than implementing concurrency control for live co-editing, ContentCollab focuses on review. The closest tools are Adobe Acrobat's shared review [3] and Hypothesis [4], both services run by their vendors. ContentCollab offers a review workflow as a deployment the team controls and observes on managed cloud infrastructure, with versioned files, role-scoped access control and comments on a specific version.

## Objectives

Objectives (D5):

1. **A review workflow for one document:** upload it as a version, share it with a role, comment and mention, and see new comments live (D3, D4).
2. **A stateful system on managed Kubernetes:** containerized services, PostgreSQL on a persistent block volume and files in object storage (D1, D2).
3. **Four advanced features, each shown on the live system:** security, CI/CD, real-time updates, and auto-scaling with high availability (D5). A serverless function was added for the final deliverable (D39).
4. **Monitoring an operator can read at a glance:** the cluster, the database and the alerts shown inside the product (D19, D31, D35).

## Technical Stack

![Cluster architecture on DigitalOcean Kubernetes: Gateway, web, api, worker, Redis, PostgreSQL, Spaces, the function, monitoring and CI/CD](docs/img/cluster-architecture.png)

*Figure 1. The deployed system: what runs in the cluster, what runs outside it, and which arrows carry traffic, data, deploys and metrics.*

| Layer | Choice | Decision |
|-------|--------|----------|
| Orchestration | **Kubernetes** on DigitalOcean (DOKS), region NYC3, two `s-2vcpu-4gb` nodes; one Kustomize base with `minikube` and `doks` overlays (`k8s/`) | D1, D13 |
| Containers | Docker images for api, web and worker, built by CI, tagged with the commit SHA and pushed to GitHub's registry; Docker Compose for local runs | D7, D25 |
| API | Node.js 24, TypeScript, Express and Socket.IO; stateless, so any pod can serve any request | D10 |
| Web client | React built by Vite, served as static files by an unprivileged nginx container (uid 101) | D8, D27 |
| Worker | Node.js on a BullMQ queue in Redis, for work kept off the request path | D9, D21 |
| Database | PostgreSQL 18 as a CloudNativePG cluster of two instances on the two nodes, each on a 5 GiB block volume with the Retain policy; the app uses the `pg-rw` Service, which follows the primary; a nightly `pg_dump` CronJob to Spaces. Live since 3 December; before it, one StatefulSet pod (kept as the way back) | D2, D15, D30, D43 |
| Files | DigitalOcean Spaces (S3-compatible), so every API replica sees the same files | D2 |
| Real-time | Socket.IO with the Redis adapter (Redis 8), so an event on one API pod reaches viewers on the others | D4, D12 |
| Traffic | Gateway API with NGINX Gateway Fabric 2.9.0, cert-manager and Let's Encrypt, HTTPS on `contentcollab.app` | D11, D13, D29 |
| Scaling and availability | HorizontalPodAutoscaler (2 to 5 API pods at 70% CPU), a PodDisruptionBudget, rolling updates with no unavailable pod, a 10 s pre-stop drain, a spread rule across nodes | D5, D14 |
| Serverless | One DigitalOcean Function, `compare/diff`, with the in-API diff as the fallback | D39 |
| CI/CD | GitHub Actions: checks on every pull request; on merge, images, a migration Job, the rollout, a smoke check, and an undo of what the run changed if it fails | D20, D24, D25 |
| Monitoring | Prometheus, kube-state-metrics and Grafana in an `observability` namespace; `/metrics` and JSON request logs; the Operations page; DigitalOcean metrics and three alert policies | D16, D19, D31, D35 |

**Why Kubernetes and not Docker Swarm (D1).** Auto-scaling needs an autoscaler, which Swarm lacks (D1, lecture 6). The database needs a volume that follows its pod: a PersistentVolumeClaim reattaches the block volume on whichever node runs PostgreSQL, while a Swarm named volume pins the service to one node. Both were measured: the autoscaler took the API from 2 to 5 pods ([`2026-11-21-hpa-watch.txt`](docs/evidence/2026-11-21-hpa-watch.txt)), and a node drain moved the then single PostgreSQL pod with its data ([`2026-11-20-restart-test-drain.txt`](docs/evidence/2026-11-20-restart-test-drain.txt)). The cost is more objects to get right, so CI renders both overlays and checks them against the Kubernetes schemas.

**Constraints of this project that shaped the stack.**

- **Traffic entry.** Best-effort maintenance of ingress-nginx ended in March 2026 [1], so traffic enters through the Gateway API (D11). Its default 1 MiB body limit would refuse uploads the API accepts, so one policy raises it to 50 MiB; a 2 MiB file came back identical ([`2026-11-21-gateway-body-limit-check.txt`](docs/evidence/2026-11-21-gateway-body-limit-check.txt), D29).
- **A blind autoscaler.** DOKS ships no metrics-server, so the autoscaler first read `cpu: <unknown>` and could not scale. A pinned install fixed it, and the load test now refuses to start while the autoscaler cannot read CPU (D5).

### Measured trade-offs and what would change each choice (#183)

Each row is one decision record in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). A number is given only where it was measured on this system or read from the provider's price page.

| Choice | Alternative | Measured evidence | Limitation | What would change it |
|---|---|---|---|---|
| PostgreSQL on block volumes, two instances under CloudNativePG (D2, D15, D43) | Managed PostgreSQL; one StatefulSet pod | The volume costs about US$0.02 a day ([`COST_PLAN.md`](docs/COST_PLAN.md)); the smallest managed PostgreSQL is US$15.15 a month [2], checked 5 December 2026. One pod: data survived a pod delete and a node drain ([drain test](docs/evidence/2026-11-20-restart-test-drain.txt)); a restart paused the site 12 to 20 s. Two instances: on a test copy of the manifest (app not switched), with the primary deleted, the Service followed the new primary after 6.7 s, reads worked after 3.6 s and the first write after 5.1 s, nothing lost ([`2026-12-03-db-failover-doks.txt`](docs/evidence/2026-12-03-db-failover-doks.txt)) | The second instance and the operator together request 356Mi of memory. Replication is asynchronous, so the last commit before a failure can be lost; no point-in-time recovery; a lost node and the app's reconnection under load were not tested | A need for point-in-time recovery, or no capacity to run an operator |
| Autoscaling at 70% CPU, 2 to 5 pods (D14) | A 50% target, or fixed replicas | 2 to 3 to 5 pods under load, back to 2 about 3.4 minutes after it stopped ([`2026-11-25-load-hpa.txt`](docs/evidence/2026-11-25-load-hpa.txt)); on 21 November 0 failed requests at 50 req/s and 16 (0.06%) at 150 req/s ([`docs/loadtest/`](docs/loadtest/)) | The 50% target was not measured. One later laptop run failed 72% of requests at 150 req/s while a generator inside the cluster served all of them; the laptop's network is the likely cause, not proven ([`2026-11-25-load-regression.txt`](docs/evidence/2026-11-25-load-regression.txt)) | Latency targets below the measured p95 |

## Features

Everything in this section is merged and deployed unless it says "in review".

### What a user can do

- **Sign-in and roles.** Registration and login with bcrypt-hashed passwords and signed tokens. Four roles (Owner, Editor, Commenter, Viewer) are checked by middleware before each action (PR #111).
- **Documents and versions.** The Documents page lists and uploads documents (PR #165). A drop zone takes several files at once, each with its own result, and short notices report state changes (PR #193, D40). Uploading to an existing document adds a version; the versions panel lists, downloads and reverts them (PRs #116, #154). A PDF or image version is shown in the page (PR #91).
- **Compare two versions.** For text and Markdown, a line diff with added and removed counts, computed by the serverless function with the API as the fallback (PRs #172, #188; D33, D39).
- **Sharing.** With a named user and a role, or by a link with an expiry (PR #114); a share form on each document the user owns (PR #146).
- **Comments.** Threads, replies, resolve and @-mentions, live for everyone viewing the same version (PRs #135, #136, #144, #167; D28). Pins are stored but not drawn.

![A comment posted through one API pod is stored in PostgreSQL and reaches a second browser through Redis](docs/img/request-path.png)

*Figure 2. A comment posted through one API pod is stored in PostgreSQL and reaches a viewer connected to another pod through the Redis adapter.*

### The Operations page

The admin's `#/ops` page shows what `kubectl` and Grafana would show, so the demo never needs a terminal (D31). Four health lines open it (containers, replicas ready, traffic, database disk), each a word and a shape: OK, Check or Not measured (D35). One action bar holds the restarts and the Grafana link; a restart asks for confirmation, is limited to admins and one a minute, and appears in Recent events (D36). The database's disruption budget refuses a stop of the primary, so that button answers "refused" (D43, #209). Cards below cover the workloads, database, storage, autoscaler and alerts, with Grafana embedded (D37, D41, D44). A failed source shows its reason, not an empty card (D35).

### Core course requirements

| Requirement | How it is met | A challenge specific to this project, and how it was handled and checked | Evidence |
|---|---|---|---|
| Docker and Docker Compose | api, web and worker images; `compose.yaml` runs them with PostgreSQL and Redis, healthchecks on the long-running services, and the migrations as a one-shot service that must finish before the API starts | The image CI built for a commit is the one deployed; the web image runs as the unprivileged nginx user | D7, D27; [`2026-11-23-cloud-test.txt`](docs/evidence/2026-11-23-cloud-test.txt) |
| PostgreSQL with persistent storage | Two CloudNativePG instances on 5 GiB block volumes with Retain (one StatefulSet pod until 3 December); files in Spaces; a nightly dump to Spaces | Files cannot live on a pod's disk when several replicas serve them (D2). A volume is not a backup: the nightly dump, restored into a scratch database, matched all 11 tables' row counts. The first restart test crashed both API pods because an idle connection's error had no listener; it is now logged, not fatal (D26) | [`2026-11-20-restart-test-drain.txt`](docs/evidence/2026-11-20-restart-test-drain.txt), [`2026-11-25-backup-restore.txt`](docs/evidence/2026-11-25-backup-restore.txt); D15, D26, D30 |
| Orchestration | Deployments behind Services, the autoscaler, a PodDisruptionBudget, rolling updates, a Gateway, two nodes | Migrations run as a Job before each rollout, and CI refuses a migration that would break the release still serving (expand first, contract a release later). A spread rule prefers both nodes for API pods, because the default spread scores nothing on nodes without a zone label | D5, D14, D20, D24; [`ci-cd.md`](docs/evidence/ci-cd.md) |
| Monitoring | DigitalOcean metrics and three alert policies (applied; firing and e-mail delivery untested); Prometheus, kube-state-metrics and Grafana; `/metrics` and JSON logs; the Operations page | The Operations page's request log was empty for days: the Kubernetes API answered 406 to one header and the code dropped every failed read. A failed source now shows its reason | D19, D35; [`2026-11-22-do-alerts.txt`](docs/evidence/2026-11-22-do-alerts.txt), [`2026-11-25-ops-read.txt`](docs/evidence/2026-11-25-ops-read.txt) |

### Advanced features

| Feature | What it is | How it fits the system | Evidence |
|---|---|---|---|
| Security | bcrypt passwords, signed tokens, a role check before every action, share links with an expiry, HTTPS at the Gateway, keys only in Kubernetes Secrets, a non-root web image | The deploy pipeline holds no cluster file: it asks DigitalOcean for credentials that expire after 600 s (D13) | PRs #111, #114, #145, #164; D13, D29 |
| CI/CD | Tests gate every merge; images pinned to the commit; a migration Job before each rollout; a failed rollout is undone, and only what that run changed | A deliberately broken web config failed its rollout, the pipeline undid the api, web and worker rollouts, and `/health` answered 200 throughout (PRs #168, #169) | D20, D24, D25; [`2026-11-23-rollback.txt`](docs/evidence/2026-11-23-rollback.txt) |
| Real-time | Socket.IO over WebSocket with the Redis adapter; the web client's live-comments hook | It is why the API can be stateless and scaled: no pod holds a viewer the others cannot reach | D4, D12, D28; [`2026-11-25-recovery.txt`](docs/evidence/2026-11-25-recovery.txt), `scripts/cross-replica.mjs` |
| Auto-scaling and high availability | Autoscaler 2 to 5 pods at 70% CPU, pods spread over two nodes, rolling updates with no unavailable pod, a 10 s pre-stop drain | A rolling restart at 50 req/s inside the cluster lost 0 of 4,501 requests; through the public URL it lost 28 of about 6,000. A deleted API pod was back in 17.7 s with 29 of 29 health probes answering 200 (D14) | D14; [`2026-11-21-hpa-watch.txt`](docs/evidence/2026-11-21-hpa-watch.txt), [`2026-11-25-recovery.txt`](docs/evidence/2026-11-25-recovery.txt) |
| Serverless (added) | The version comparison's line diff as a DigitalOcean Function, called with a 2 s limit | Any failure falls back to the same diff in the API, so the user never sees it | D39; [`2026-11-25-serverless-function.txt`](docs/evidence/2026-11-25-serverless-function.txt) |

![Autoscaling on 25 November: api replicas go from 2 to 3 to 5 under load and back to 2 after it stops](docs/img/autoscaling.png)

*Figure 3. The autoscaler adds api pods as CPU passes 70% and removes them after the load stops.*

### Edge cases and operational concerns

- **Dependency outages.** A stopped database or failing Spaces answers 503 with a plain sentence and `Retry-After`, not "Internal Server Error" (PR #196, merged 3 December; D42, [`docs/FAILURE_MODES.md`](docs/FAILURE_MODES.md)). Covered by tests, not drilled against a stopped production database.

Merged on 3 December and live: the second PostgreSQL instance (#205), the 503 answers (#196) and the Operations page following the new primary (#209). In review, not counted as done: tags with metadata export (#194) and e-mail on share and mention (#210, for #44). Not built: search, drawn comment pins, and database disk used on the Operations page ("not measured", #202).

## User Guide

1. **Register and sign in** at https://contentcollab.app/. Enter your email and password, or choose "Need an account? Register". The screenshots below were taken signed in as the Admin demo account unless a step says otherwise.

   ![Sign-in page with email and password fields, a Sign in button and a link to register](docs/img/screens/signin.png)

2. **Open a document.** After sign-in the Documents page lists the documents you can read, with your role and the time of the last change, and an Open link to the latest version. The same page uploads a new document: drop files on the zone or choose them, with an optional title (used when one file is uploaded; several files use their file names). Allowed: PDF, PNG, JPEG, Word, Excel, PowerPoint, text and Markdown, up to 50 MiB. Not on this page: search, tags and delete (D28; PR #165).

   ![Documents page signed in as Admin: a drop zone, a Title field, the Upload button, the result of two uploaded files and a list of documents with role, update time, Open and Share](docs/img/screens/documents-page.png)

3. **Upload a new version.** Open a document, choose a file under "New version (a file)" and press "Upload as a new version". The list shows the new version with a download link; a file identical to the latest version is refused (409).
4. **Comment and mention.** Type a comment with `@Name`; everyone viewing the version sees it with no refresh, and the person mentioned gets a notice. Reply, Resolve and Delete sit under each comment. The screenshot, taken on 21 November signed in as the Presenter demo account, shows the versions panel above a live thread.

   ![Document page signed in as Presenter: the versions panel with a New version upload form above a live comment thread containing a comment that mentions @Presenter, a reply and a third comment](docs/img/screens/live-comment.png)

5. **Share.** On the Documents page, the Share button on a document you own fills the "Share a document" form below the list with that document. Enter the other person's email, choose viewer, commenter or editor, and press Share. The page answers "Shared with <email> as <role>." The document then appears in that person's list, and the API refuses any action the role does not allow (403).

   ![The Share a document form on the live site with the document id, the email of the user and the role list open on viewer, commenter and editor](docs/img/share-display.png)

6. **Operations page** (admin only), `#/ops`. Read the four health lines first: OK, Check or Not measured, each with a matching shape ("Not measured" means the series is not collected, not zero). The bar under the heading holds "Restart the database pod", "Restart an API pod" and the Grafana link; a restart asks for confirmation. Restarting an API pod stops one pod while the other serves, and Recent events shows the drill. "Restart the database pod" now answers that the disruption budget allows no stop right now, and nothing is stopped (D43). The Grafana dashboard at the bottom needs a Grafana sign-in in the same browser. `[TODO: Nabeegh, signed-in screenshots before and after a restart on the final build]`
7. **Compare two versions** of a text or Markdown document. In the versions panel, under "Compare versions", choose a "From version" and a "To version" and press Compare. Each changed line is marked Added or Removed, under a count of each. A file over 2 MiB, or a type other than text or Markdown, shows the two versions by name instead of a diff. `[TODO: Nabeegh, signed-in screenshot of a compare on the live site]`

## Development Guide

The steps run top to bottom on a fresh clone. Commands are for a POSIX shell (Git Bash on Windows). Every command below is one that CI or the project's scripts already run.

1. **Prerequisites.** Docker with Compose, Node.js 24, git, Python 3 with PyYAML (on Windows the command may be `python`), and `yq` (mikefarah, version 4) for `k8s/observability/*.test.mjs`. For the cluster steps also `kubectl`, Helm and `doctl`.
2. **Clone and configure.**

   ```bash
   git clone -c core.autocrlf=false https://github.com/nabeegh-khan/contentcollab.git
   cd contentcollab
   cp .env.example .env
   ```

   `core.autocrlf=false` matters on Windows: with CRLF, `format:check` reports every file and four tests in `web/src/presentationSize.test.js` fail. Run every command from Git Bash, not PowerShell; the script tests stub `curl` and `kubectl` on a POSIX `PATH`.

   `.env.example` lists what a local run needs (ports, database and Redis connection, Spaces endpoint, region, bucket and keys, the token signing key). Fill in the values it marks; `.env` is never committed. To open `#/ops` locally, add `OPS_ADMIN_USER_IDS` (comma-separated user ids). `LOG_LEVEL`, the function and summary variables, and the cluster-only `PROMETHEUS_URL` and `GRAFANA_URL` are optional and not listed.
3. **Database setup** (schema, migrations, seed).

   1. The schema is three node-pg-migrate files in `api/migrations/`: `1794275662371_init.js` creates eight tables (users, documents, document_versions, shares, comments, comment_mentions, tags, document_tags); `1795101741000_document_versions_reverted_from.js` adds the column a revert needs; `1795300000000_ops_drills.js` adds the table behind the Operations page's restart log. Each has an `up` and a `down`, and node-pg-migrate records what ran in `pgmigrations`.
   2. Docker Compose applies them: `docker compose up --build` waits for `db` to pass `pg_isready`, runs the one-shot `migrate` service (`npm run migrate -- up`), and only then starts the API. To apply them to a database on localhost: `cd api && PGHOST=localhost PGUSER=test PGPASSWORD=test PGDATABASE=contentcollab_test npm run migrate -- up` (step 6 does this). In the cluster a Job runs the same command before each rollout (D20).
   3. There is no seed migration, so a new database is empty. Register users in the web client or with `POST /api/v1/auth/register`; `scripts/demo-preflight.sh` does that for the two demo accounts and two documents on the live site. `scripts/demo-seed.sql` is the fallback (D28): rows only, so Download fails for them. Run it after both users exist, against a database that publishes its port (`compose.test.yaml` does): `PGHOST=localhost PGUSER=test PGPASSWORD=test PGDATABASE=contentcollab_test psql -v ON_ERROR_STOP=1 -v owner_email=<email> -v second_email=<email> -f scripts/demo-seed.sql`.

4. **File storage, local compared with Spaces.** The API has no local file store: `api/src/lib/storage.ts` streams every upload and download to an S3-compatible bucket with the AWS SDK (multipart, 5 MiB parts), and `compose.yaml` starts no storage service. In the cluster the bucket is DigitalOcean Spaces in TOR1, with its keys in the app Secret; files are not on a pod's disk, so every replica sees them and a pod or node loss cannot take them (D2). Locally the five `SPACES_*` values in `.env` must be non-empty, or the API refuses to start (`validateStorageConfig`). With placeholders the API starts and `/health` answers, and everything except file upload and download works; to store files, put the details of a bucket of your own in `.env`. Not tested against a local S3-compatible server.

5. **Run the stack locally.**

   ```bash
   docker compose up --build
   curl http://localhost:3000/health
   ```

   Expected: the `migrate` service exits after applying the migrations, the API starts only after it, and the health check answers `{"status":"ok","postgres":"ok","redis":"ok"}`. The web client is at http://localhost:8080.
6. **Run the tests.** The API tests need their own PostgreSQL and Redis:

   ```bash
   docker compose -f compose.yaml -f compose.test.yaml up -d db redis
   cd api && npm ci && PGHOST=localhost PGUSER=test PGPASSWORD=test PGDATABASE=contentcollab_test npm run migrate -- up && cd ..
   cd api && npm run typecheck && npm run lint && npm run format:check && npm test && cd ..
   cd worker && npm ci && npm run typecheck && npm run lint && npm test && cd ..
   cd web && npm ci && npm run lint && npm run format:check && npm test && cd ..
   ```

   Expected: each command exits 0 with no failed tests. The manifest, workflow and script checks run without a cluster:

   ```bash
   python3 -m unittest tests.test_k8s_deploy tests.test_k8s_status_rbac tests.test_deploy_undo tests.test_gateway_body_size tests.test_grafana_route tests.test_backup_cronjob tests.test_functions_deploy tests.test_db_ha -v
   node --test scripts/*.test.mjs
   node --test k8s/observability/*.test.mjs
   node scripts/migration-compat.mjs api/migrations
   kubectl kustomize k8s/doks > /dev/null
   ```

   Expected: unittest ends with `OK` and every command exits 0; the migration check fails on a migration that would break the release still serving (D24).
7. **The cloud cluster.** `cluster-up.sh` stops unless `KUBE_CONTEXT` names `kubectl`'s current context, and `observability-up.sh` unless the context is the expected one, so neither touches the wrong cluster (D32). `cluster-up.sh` also needs `k8s/base/secrets.yaml`, made from `secrets.example.yaml` and never committed. The database operator is installed once by hand: `kubectl apply --server-side -k k8s/cnpg` (D43).

   ```bash
   KUBE_CONTEXT=<context> LETSENCRYPT_EMAIL=<address> bash scripts/cluster-up.sh
   bash scripts/observability-up.sh
   BASE=https://contentcollab.app bash scripts/smoke.sh
   ```

   `cluster-up.sh` creates the cluster (NYC3 by default), installs the Gateway API resources, NGINX Gateway Fabric and cert-manager, and applies `k8s/doks`. `smoke.sh` reads response bodies, not only status codes. After that, every merge to `main` deploys through `.github/workflows/deploy.yml`.
8. **Credentials.** Sent to the TA on 3 December 2026: a password-protected archive (`.env` and `k8s/base/secrets.yaml`, with a README) to Gabriel Ona by email, and the password in a separate email.

## Deployment Information

- **Live URL:** https://contentcollab.app/ (health check: https://contentcollab.app/health). Grafana: https://contentcollab.app/grafana/ (sign-in required).
- **Where it runs:** DigitalOcean Kubernetes, region NYC3, one node pool of two `s-2vcpu-4gb` nodes that may autoscale to three; Kubernetes v1.37.0, read live on 4 December 2026 with `kubectl get nodes`. Files are in a Spaces bucket in TOR1. The cluster stays up through grading ([`COST_PLAN.md`](docs/COST_PLAN.md)).
- **What runs there:** two to five API pods, two web pods, one worker, two PostgreSQL instances (primary `pg-1`, both ready on 4 December) with the CloudNativePG operator, Redis, the Gateway pod, and Prometheus, kube-state-metrics and Grafana in their own namespace. The serverless function runs in DigitalOcean Functions, NYC1.

### Checks on the live system

Each check ran against https://contentcollab.app, and its raw output is kept in `docs/evidence/`.

| What | How | Result | Evidence |
|---|---|---|---|
| The demo path works end to end | Two scripted runs: sign-in, upload, download, share, a live comment, the Operations page, the embedded Grafana, a database restart (single pod) | 14 of 14 steps in both runs. The comment reached the second user 57 and 58 ms after the post; the site answered again 12 and 20 s after the restart; the embedded dashboard showed data on five panels | [`2026-11-28-demo-path.txt`](docs/evidence/2026-11-28-demo-path.txt) |
| A backup can be restored | A fresh dump from the nightly job, restored into a scratch database with `scripts/restore-check.sh` | Row counts equal in all 11 tables; the scratch database dropped; the live one only read | [`2026-11-25-backup-restore.txt`](docs/evidence/2026-11-25-backup-restore.txt) |

## AI Assistance & Verification

Where AI meaningfully contributed: reading current documentation and comparing options before a decision (the Gateway API after the ingress-nginx retirement, D11; the database failover options of D43), drafting Kubernetes manifests, CI steps, scripts and tests, and reviewing changes before merge. `ai-session.md` keeps representative interactions in the course format.

Eyrika used AI to compare design trade-offs and draft backend or database changes, verifying behavior against local tests and schema constraints before committing.

One suggestion that was wrong (`ai-session.md`, "Spreading the API replicas across nodes (#69)"): the AI proposed the right mechanism, a topology spread rule across nodes, but gave two wrong reasons: that the scheduler's default already allows a skew of 3, and that the soft `ScheduleAnyway` setting was needed for single-node minikube. The Kubernetes documentation and `kubectl get nodes` showed the real reason: the default spread scores nothing on nodes without a zone label, and the cluster's nodes have none. A CI check was written first, failed on the old manifests and passed with the rule.

How correctness was verified: tests written first and seen failing (for example the Gateway namespace fault, `ai-session.md`); an independent read of each change; live checks kept in `docs/evidence/`; versions, flags and prices from the official source, dated in `docs/BUILD_LOG.md`.

Milton did not use AI tools for code, and occasionally used Google's AI Mode to debug quick issues while testing and reviewing pull requests.

`[TODO: Jyotiraditya, one sentence on your own use of AI tools; nothing in your pull requests or ai-session.md states it]`

## Individual Contributions

From merged pull requests and the issue board on 4 December (`gh pr list --state merged`: 82 by Nabeegh, 7 by Jyotiraditya, 7 by Milton, 4 by Eyrika). Closed pull requests are named as closed.

- **Nabeegh Khan:** the cloud side and its integration. Orchestration: the DOKS cluster and bring-up scripts, the Kustomize overlays, the Gateway with HTTPS, PostgreSQL with its Retain volume, the nightly backup and restore check, the second database copy and its cut-over, and the autoscaler, disruption budget and spread rules with the tests that measured them. CI/CD: pull-request checks, images pinned to the commit, the migration Job, the expand/contract check and the undo of a failed rollout. Monitoring: Prometheus, Grafana, request logs, alert policies and the Operations page. The worker, the serverless function, and the web client's versions panel, comparison, share form and upload drop zone. The test harness, live evidence, architecture and build log, and coordination: the board, reviews of teammates' pull requests and the demo. Representative pull requests: #103, #145, #164, #168, #172, #188, #193, #205 and #209.
- **Eyrika Liu** (`@Oct31yrika`): API: authentication and roles (#111), shares by user and link (#114), documents and versions (#116); proposal section 1 (#66). Reviewed #20, #31, #34 and #85. Open follow-ups #129, #130 and email on share and mention #44.
- **Jyotiraditya Kale** (`@Jyotiraditya7`): database schema and first migration (#88), Spaces storage module (#89), threaded comments and mentions (#135), the Socket.IO server with the Redis adapter (#136), the reverted-from migration (#137), proposal section 4 draft (#33). The web client's live-comments hook (#167, merged 28 November, closing #46). Reviewed #34 and #66. Review decisions per version (#24) are open.
- **Milton Wang** (`@MWang-max`): the React skeleton served by Nginx (#86, closing #47); the API contract review (#85, closing #10); section 3 of the proposal, the plan, internal deadlines and responsibilities of each member (#34, closing #7); the project introduction (#134, with an edit for clarity in #163); the presentation deck and logistics. Drafted sign-in and the document list (#93, closed without merging; the work landed through #165), the document view (#91, merged 28 November, for #49) and a nightly backup (#143, closed without merging). Reviewed #18, #35, #59, #71, #76, #78, #133, #146 and #148, and the teammates' proposal drafts (#31, #33, #71).

## Lessons Learned and Concluding Remarks

A failure that is quiet is worse than one that is loud. The Operations page's request log sat empty for days because one read failed with a 406 error and the code dropped it silently (D35). A check that fails first is worth more than one that passes: after a merge once left one test nested inside another (`docs/BUILD_LOG.md`, 22 November), every fault gets a check that is seen failing before the fix.

We learned to click through the page as a user does, and not only call the API. A browser run of the demo found nine layout and wording faults that the API checks had passed.

We also learned to measure before claiming. After spreading the pods, the drain and the disruption budget needed several attempts before an in-cluster rolling restart lost no requests. Sixteen requests still failed at 150 requests per second, so the claim is "reduced", not "none" (D14).

Finally, tools have to fit the cluster they run on. The Datadog agent did not fit the first 2 GB nodes, while Prometheus and Grafana did once the nodes grew (D18, D19). A single database pod limited our availability, so we added a second PostgreSQL instance (#205, D43).

### References

1. Kubernetes Blog, "Ingress NGINX Retirement: What You Need to Know", 11 November 2025, checked 5 December 2026. https://kubernetes.io/blog/2025/11/11/ingress-nginx-retirement/
2. DigitalOcean, "Managed Databases pricing", checked 5 December 2026. https://www.digitalocean.com/pricing/managed-databases
3. Adobe, "Share PDF files for review", checked 6 November 2026. https://www.adobe.com/acrobat/features/share-and-review-pdfs.html
4. Hypothesis, "Social Annotation Tool for Higher Education", checked 6 November 2026. https://web.hypothes.is/

## Video Demo

`[TODO: Nabeegh, the 2 to 5 minute video URL, recorded on the deployed site on Sat 5 Dec]`

## Repository layout

```
api/                 the JSON API (Express, Socket.IO); routes, middleware, services, db, tests
web/                 the small React frontend, served as static files by its own container
worker/              the BullMQ worker on Redis (the comparison moved to the API and the function, D39)
k8s/                 Kubernetes manifests, with minikube and DigitalOcean overlays
scripts/             cluster, volume, migration, backup and smoke-test scripts
tests/               Python checks of the manifests, scripts and backup job
functions/           the serverless line-diff function (DigitalOcean Functions)
.github/workflows/   CI on pull requests, deploy on merge to main
docs/
  ARCHITECTURE.md    decisions with the options weighed; the source for proposal section 2
  BUILD_LOG.md       dated record of the cluster build: decisions, evidence, incidents, sources
  PLAN.md            stages, owners, integration, risks; the source for proposal section 3
  PRACTICES.md       the engineering practices we hold to, with their course sources
  report/            the long version of this report
  evidence/          raw output of every live check
  ECE1779_Team22_Project_Proposal.md  the proposal, one section per owner
  API.md             the endpoint contract (written before feature work starts)
  meetings/          one file per team meeting, YYYY-MM-DD.md
.env.example         environment variable template; copy to .env, which is never committed
ai-session.md        the AI interactions log the course requires
```

Most code folders have a README saying what goes in it, its layout, and the practices that apply there. `compose.yaml` runs the local stack; `compose.test.yaml` runs the API tests.
