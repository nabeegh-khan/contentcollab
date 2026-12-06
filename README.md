# ContentCollab

Video demo: [watch on Google Drive](https://drive.google.com/file/d/1mC_KA_8J24k234IqPfi_7mr-bCGsvVyD/view?usp=sharing) | Live site: https://contentcollab.app

![Two people review the same document: a comment typed in one window appears in the other](docs/img/demo.gif)

## Team Information

| Name | Student number | U of T email | GitHub |
|:---:|:---:|:---:|:---:|
| Milton Wang | 1009114192 | milt.wang@mail.utoronto.ca | @MWang-max |
| Jyotiraditya Kale | 1013397370 | jyotiraditya.kale@mail.utoronto.ca | @Jyotiraditya7 |
| Yiqing (Eyrika) Liu | 1008052580 | eyrika.liu@mail.utoronto.ca | @Oct31yrika |
| Nabeegh Khan | 1001388152 | nabeegh.khan@mail.utoronto.ca | @nabeegh-khan |

## Motivation

Reviewing a document with remote colleagues can mean attachments in email threads, where comments and versions drift apart. ContentCollab keeps one document, its versions and the discussion about a specific version in one place. The cloud problem is what makes it a course project: comments must reach everyone looking at that version, including people connected to different servers; data must survive a restart; and the service must stay up when a server dies or load grows.

ContentCollab supports review, not live co-editing. Two existing tools that cover part of this are Adobe Acrobat's shared review [1] and Hypothesis [2], both services run by their vendors. ContentCollab offers a review workflow as a deployment the team controls and observes on managed cloud infrastructure, with versioned files, role-scoped access control and comments on a specific version.

## Objectives

1. **A review workflow for one document:** upload it as a version, share it with a role, comment and mention, and see new comments live.
2. **A stateful system on managed Kubernetes:** containerized services, PostgreSQL on persistent block volumes and files in object storage.
3. **Advanced features running on the live system:** Security enhancements, CI/CD pipeline, Real-time functionality, Auto-scaling and high availability, Serverless integration, Backup and recovery, and Integration with external services.
4. **Monitoring an operator can read at a glance:** the cluster, the database and the alerts shown inside the product.

## Technical Stack

![Cluster architecture on DigitalOcean Kubernetes: Gateway, web, api, worker, Redis, PostgreSQL, Spaces, the function, monitoring and CI/CD](docs/img/cluster-architecture.png)

*Figure 1. The deployed system: what runs in the cluster, what runs outside it, and which arrows carry traffic, data, deploys and metrics.*

The design decisions, each with the option it beat and its source, are in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), and the dated build record is in [`docs/BUILD_LOG.md`](docs/BUILD_LOG.md).

| Layer | Choice |
|-------|--------|
| Orchestration | **Kubernetes** on DigitalOcean (DOKS), region NYC3, two `s-2vcpu-4gb` nodes; one Kustomize base with `minikube` and `doks` overlays (`k8s/`) |
| Containers | Docker images for api, web and worker, built by CI, tagged with the commit SHA and pushed to GitHub's registry; Docker Compose for local runs |
| API | Node.js 24, TypeScript, Express and Socket.IO; stateless, so any pod can serve any request |
| Web client | React built by Vite, served as static files by an unprivileged nginx container (uid 101) |
| Worker | Node.js on a BullMQ queue in Redis, for work kept off the request path |
| Database | PostgreSQL 18 as a CloudNativePG cluster of two instances on the two nodes, each on a 5 GiB block volume with the Retain policy; the app uses the `pg-rw` Service, which follows the primary; a nightly `pg_dump` CronJob to Spaces |
| Files | DigitalOcean Spaces (S3-compatible), so every API replica sees the same files |
| Real-time | Socket.IO with the Redis adapter (Redis 8), so an event on one API pod reaches viewers on the others |
| Traffic | Gateway API with NGINX Gateway Fabric 2.9.0, cert-manager and Let's Encrypt, HTTPS on `contentcollab.app` |
| Scaling and availability | HorizontalPodAutoscaler (2 to 5 API pods at 70% CPU), a PodDisruptionBudget, rolling updates with no unavailable pod, a 10 s pre-stop drain, a spread rule across nodes |
| Serverless | One DigitalOcean Function, `compare/diff`, with the in-API diff as the fallback |
| CI/CD | GitHub Actions: checks on every pull request; on merge, images, a migration Job, the rollout, a smoke check, and an undo of what the run changed if it fails |
| Monitoring | Prometheus, kube-state-metrics and Grafana in an `observability` namespace; `/metrics` and JSON request logs; the Operations page; DigitalOcean metrics and three alert policies; four Prometheus alert rules |

**Why Kubernetes and not Docker Swarm.** Auto-scaling needs an autoscaler, which Swarm lacks (lecture 6). The database needs a volume that follows its pod: a PersistentVolumeClaim reattaches the block volume on whichever node runs PostgreSQL, while a Swarm named volume pins the service to one node. Both were measured: the autoscaler took the API from 2 to 5 pods, and a node drain moved the then single PostgreSQL pod with its data. The cost is more objects to get right, so CI renders both overlays and checks them against the Kubernetes schemas.

**Constraints of this project that shaped the stack.**

- **Traffic entry.** Best-effort maintenance of ingress-nginx ended in March 2026 [3], so traffic enters through the Gateway API. Its default 1 MiB body limit would refuse uploads the API accepts, so one policy raises it to 50 MiB; a 2 MiB file came back identical.
- **A blind autoscaler.** DOKS ships no metrics-server, so the autoscaler first read `cpu: <unknown>` and could not scale. A pinned install fixed it, and the load test now refuses to start while the autoscaler cannot read CPU.

### Measured trade-offs and what would change each choice

Every number was measured on this system or read from a cited source.

| Choice | Alternative | Measured evidence | Limitation | What would change it |
|---|---|---|---|---|
| PostgreSQL on block volumes, two instances under CloudNativePG | Managed PostgreSQL; one StatefulSet pod | Each 5 GiB volume costs about US$0.02 a day; the smallest managed PostgreSQL is US$15.15 a month [4], checked 4 December 2026. With one pod, data survived a pod delete and a node drain, and a restart paused the site 12 to 20 s. With two instances, on a test copy of the manifests, the Service followed the new primary within 6.7 s of the primary's deletion, reads worked within 3.6 s and the first write within 5.1 s, with nothing lost ([failover test](docs/evidence/2026-12-03-db-failover-doks.txt)) | The second instance and the operator request 356Mi of memory. Replication is asynchronous, so the last commit before a failure can be lost; there is no point-in-time recovery | A need for point-in-time recovery, or no capacity to run an operator |
| Autoscaling at 70% CPU, 2 to 5 pods | A 50% target, or fixed replicas | 2 to 3 to 5 pods under load, back to 2 about 3.4 minutes after it stopped; 0 failed requests at 50 req/s and 16 (0.06%) at 150 req/s ([load test](docs/loadtest/)) | Only the 70% target was measured, and a later run from a laptop failed 72% of requests at 150 req/s | Latency targets below the measured p95 |

## Features

Everything below runs on the live site. Each line names the course requirement or advanced feature it meets.

### What a user can do

- **Sign-in and roles.** Registration and login with bcrypt-hashed passwords and signed tokens. Four roles (Owner, Editor, Commenter, Viewer) are checked by middleware before each action. *Security enhancements.*
- **Documents and versions.** The Documents page lists and uploads documents; a drop zone takes several files at once, each with its own result. Uploading to an existing document adds a version; the versions panel lists and downloads them, and a PDF or image version is shown in the page. *PostgreSQL and persistent storage.*
- **Compare two versions.** For text and Markdown, a line diff with added and removed counts, computed by a DigitalOcean Function with the API as the fallback. *Serverless integration.*
- **Sharing.** With a user and a role, or by an expiring link made and revoked on the document page. *Security enhancements.*
- **Comments.** Threads, replies, resolve and @-mentions, live for everyone viewing the same version; authors edit or delete their own. *Real-time functionality.*
- **E-mail on share and mention.** The API queues a job and the worker sends the message through Brevo. *Integration with external services.*

![A comment posted through one API pod is stored in PostgreSQL and reaches a second browser through Redis](docs/img/request-path.png)

*Figure 2. A comment posted through one API pod is stored in PostgreSQL and reaches a viewer connected to another pod through the Redis adapter.*

### The Operations page

The admin's `#/ops` page shows what `kubectl` and Grafana would show, so the demo needs no terminal: four health lines, the restarts (admins only, one a minute, each logged in the events list) and the embedded Grafana. A failed source shows its reason, not an empty card. *Monitoring and observability.* Use is in User Guide step 6.

### Core course requirements

| Requirement | How it is met | A challenge specific to this project, and how it was handled |
|---|---|---|
| Docker and Docker Compose | api, web and worker images; `compose.yaml` runs them with PostgreSQL and Redis, healthchecks on the long-running services, and the migrations as a one-shot service that must finish before the API starts | The image CI built for a commit is the one deployed; the web image runs as the unprivileged nginx user |
| PostgreSQL with persistent storage | Two CloudNativePG instances on 5 GiB block volumes with Retain; files in Spaces; a nightly dump to Spaces | Files cannot live on a pod's disk when several replicas serve them. The first restart test crashed both API pods because an idle connection's error had no listener; it is now logged, not fatal |
| Orchestration | Deployments behind Services, the autoscaler, a PodDisruptionBudget, rolling updates, a Gateway, two nodes | Migrations run as a Job before each rollout, and CI refuses a migration that would break the release still serving (expand first, contract a release later). A spread rule prefers both nodes for API pods, because the default spread scores nothing on nodes without a zone label |
| Monitoring | DigitalOcean metrics and three alert policies; Prometheus, kube-state-metrics and Grafana; `/metrics` and JSON logs; the Operations page | The Operations page's request log was empty for days: the Kubernetes API answered 406 to one header and the code dropped every failed read. A failed source now shows its reason |

### Advanced features

| Feature | What it is | How it fits the system, and how it was checked |
|---|---|---|
| Security enhancements | bcrypt passwords, signed tokens, a role check before every action, share links with an expiry, HTTPS at the Gateway, keys only in Kubernetes Secrets, a non-root web image | The deploy pipeline holds no cluster file: it asks DigitalOcean for credentials that expire after 600 s |
| CI/CD pipeline | Tests gate every merge; images pinned to the commit; a migration Job before each rollout; a failed rollout is undone, and only what that run changed | A deliberately broken web config failed its rollout, the pipeline undid the api, web and worker rollouts, and `/health` answered 200 throughout |
| Real-time functionality | Socket.IO over WebSocket with the Redis adapter; the web client's live-comments hook | It is why the API can be stateless and scaled: no pod holds a viewer the others cannot reach |
| Auto-scaling and high availability | Autoscaler 2 to 5 pods at 70% CPU, pods spread over two nodes, rolling updates with no unavailable pod, a 10 s pre-stop drain, two database instances | A rolling restart at 50 req/s inside the cluster lost 0 of 4,501 requests ([restart drill](docs/evidence/2026-11-11-rollout-restart-after.txt)). A deleted API pod was back in 17.7 s with 29 of 29 health probes answering 200 |
| Serverless integration | The version comparison's line diff as a DigitalOcean Function, called with a 2 s limit | Any failure falls back to the same diff in the API, which adds up to 2 s |
| Backup and recovery | A nightly `pg_dump` CronJob writes to Spaces; `scripts/restore-check.sh` restores a dump into a scratch database | A volume is not a backup: the restored copy matched the row counts of all 11 tables, and the live database was only read |
| Integration with external services | Share and mention e-mail sent by the worker through Brevo; files in Spaces | The send runs on the queue, so a slow mail service never delays a request |

![Autoscaling on 25 November: api replicas go from 2 to 3 to 5 under load and back to 2 after it stops](docs/img/autoscaling.png)

*Figure 3. Autoscaling on 25 November.*

### Edge cases and operational concerns

- **Dependency outages.** A stopped database or failing Spaces answers 503 with a plain sentence and `Retry-After`, not "Internal Server Error".
- **Duplicate uploads.** A file identical to the latest version is refused with 409, so a double click adds no version.
- **Role limits.** The API refuses any action a role does not allow with 403, whatever the web client shows.

## User Guide

1. **Register and sign in** at https://contentcollab.app/. Enter your email and password, or choose "Need an account? Register". The screenshots below were taken signed in as the Admin demo account unless a step says otherwise.

   ![Sign-in page with email and password fields, a Sign in button and a link to register](docs/img/screens/signin.png)

2. **Open a document.** After sign-in the Documents page lists the documents you can read, with your role and the time of the last change, and an Open link to the latest version. The same page uploads a new document: drop files on the zone or choose them, with an optional title (used when one file is uploaded; several files use their file names). Allowed: PDF, PNG, JPEG, Word, Excel, PowerPoint, text and Markdown, up to 50 MiB.

   ![Documents page signed in as Admin: a drop zone, a Title field, the Upload button, a list of documents with role, update time, Open and Share, and the Share a document form](docs/img/screens/documents-page.png)

3. **Upload a new version.** Open a document, choose a file under "New version (a file)" and press "Upload as a new version". The list shows the new version with a download link; a file identical to the latest version is refused (409).
4. **Comment and mention.** Type a comment with `@Name`; everyone viewing the version sees it with no refresh, and the person mentioned gets a notice. Enter posts; Reply, Resolve, Edit and Delete sit under each comment.

   ![Document page signed in as Admin: the versions panel with Compare versions and a New version upload form above the live comment thread, each comment with Reply, Resolve, Edit and Delete](docs/img/screens/live-comment.png)

5. **Share.** On the Documents page, the Share button on a document you own fills the "Share a document" form below the list with that document. Enter the other person's email, choose Viewer, Commenter or Editor, and press Share. The document then appears in that person's list, and the API refuses any action the role does not allow (403). By link: under an open document, "Share by link" takes a role (Viewer or Commenter) and an expiry; Create link shows the address and Copy copies it. Whoever opens it signs in and lands on the document; Revoke ends access for everyone who used it.

   ![The Share a document form naming the document, with the email of the user and the role list open on Viewer, Commenter and Editor](docs/img/share-display.png)

6. **Operations page** (admin only), `#/ops`. Read the four health lines first: OK, Check or Not measured, each with a matching shape ("Not measured" means the series is not collected, not zero). The bar under the heading holds "Restart the database pod", "Restart an API pod" and the Grafana link; a restart asks for confirmation. Restarting an API pod stops one pod while the other serves, and the events list shows the drill. "Restart the database pod" answers that the disruption budget allows no stop right now, and nothing is stopped. The Grafana dashboard at the bottom needs one Grafana sign-in in the same browser, with the operator account from the credentials sent to the TA (view-only in Grafana).

   ![Operations page: Health summary with four OK badges, Kubernetes workloads and pods on two nodes, all Healthy](docs/img/screens/operations.png)

7. **Compare two versions** of a text or Markdown document. In the versions panel, under "Compare versions", choose a "From version" and a "To version" and press Compare. Each changed line is marked Added or Removed, under a count of each. A file over 2 MiB, or a type other than text or Markdown, shows the two versions by name instead of a diff.

## Development Guide

The steps run top to bottom on a fresh clone. Commands are for a POSIX shell (Git Bash on Windows). Every command below is one that CI or the project's scripts already run.

1. **Prerequisites.** Docker with Compose, Node.js 24, git, Python 3 with PyYAML, and `yq` (mikefarah, version 4) for `k8s/observability/*.test.mjs`. For the cluster steps also `kubectl`, Helm and `doctl`.
2. **Clone and configure.**

   ```bash
   git clone -c core.autocrlf=false https://github.com/nabeegh-khan/contentcollab.git
   cd contentcollab
   cp .env.example .env
   ```

   `core.autocrlf=false` matters on Windows: with CRLF, `format:check` reports every file and four tests in `web/src/presentationSize.test.js` fail. Run every command from Git Bash, not PowerShell; the script tests stub `curl` and `kubectl` on a POSIX `PATH`.

   `.env.example` lists what a local run needs (ports, database and Redis connection, Spaces endpoint, region, bucket and keys, the token signing key). `SPACES_KEY` and `SPACES_SECRET` are empty in the template: put any placeholder in both, or the API refuses to start (step 4). `.env` is never committed. To open `#/ops` locally, add `OPS_ADMIN_USER_IDS` (comma-separated user ids). `LOG_LEVEL`, the function and summary variables, and the cluster-only `PROMETHEUS_URL` and `GRAFANA_URL` are optional and not listed.
3. **Database setup** (schema, migrations, seed).

   1. The schema is five node-pg-migrate files in `api/migrations/`: `1794275662371_init.js` creates eight tables (users, documents, document_versions, shares, comments, comment_mentions, tags, document_tags); `1795101741000_document_versions_reverted_from.js` adds a revert's column; `1795300000000_ops_drills.js` the Operations restart log; `1796480000000_shares_granted_by_link.js` ties link-opened shares to their link; `1796500000000_comments_edited_at.js` marks edited comments. Each has an `up` and a `down`; `pgmigrations` records what ran.
   2. Docker Compose applies them: `docker compose up --build` waits for `db` to pass `pg_isready`, runs the one-shot `migrate` service (`npm run migrate -- up`), and only then starts the API. To apply them to a database on localhost: `cd api && PGHOST=localhost PGUSER=test PGPASSWORD=test PGDATABASE=contentcollab_test npm run migrate -- up` (step 6 does this). In the cluster a Job runs the same command before each rollout.
   3. There is no seed migration, so a new database is empty. Register users in the web client or with `POST /api/v1/auth/register`; `scripts/demo-preflight.sh` does that for the two demo accounts and two documents on the live site. `scripts/demo-seed.sql` is the fallback: rows only, so Download fails for them. Run it after both users exist, against a database that publishes its port (`compose.test.yaml` does): `PGHOST=localhost PGUSER=test PGPASSWORD=test PGDATABASE=contentcollab_test psql -v ON_ERROR_STOP=1 -v owner_email=<email> -v second_email=<email> -f scripts/demo-seed.sql`.

4. **File storage, local compared with Spaces.** The API has no local file store: `api/src/lib/storage.ts` streams every upload and download to an S3-compatible bucket with the AWS SDK (multipart, 5 MiB parts), and `compose.yaml` starts no storage service. In the cluster it is DigitalOcean Spaces in TOR1, keys in the app Secret; no file sits on a pod's disk, so every replica sees it. Locally the five `SPACES_*` values in `.env` must be non-empty, or the API refuses to start (`validateStorageConfig`). With placeholders everything except file upload and download works; to store files, put your own bucket's details in `.env`.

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

   Expected: unittest ends with `OK` and every command exits 0; the migration check fails on a migration that would break the release still serving.
7. **The cloud cluster.** Sign in first with `doctl auth init`. `cluster-up.sh` stops unless `KUBE_CONTEXT` names `kubectl`'s current context, and `observability-up.sh` unless it equals `EXPECTED_CONTEXT` (default `do-nyc3-contentcollab`), so neither touches the wrong cluster. `cluster-up.sh` also needs `k8s/base/secrets.yaml`, made from `secrets.example.yaml` and never committed. The database operator is installed once by hand: `kubectl apply --server-side -k k8s/cnpg`.

   ```bash
   KUBE_CONTEXT=<context> NODE_SIZE=s-2vcpu-4gb LETSENCRYPT_EMAIL=<address> bash scripts/cluster-up.sh
   EXPECTED_CONTEXT=<context> bash scripts/observability-up.sh
   BASE=https://contentcollab.app bash scripts/smoke.sh
   ```

   `cluster-up.sh` creates the cluster (NYC3; without `NODE_SIZE` it makes the smaller `s-2vcpu-2gb` nodes), installs the Gateway API resources, NGINX Gateway Fabric and cert-manager, and applies `k8s/doks`. `smoke.sh` reads response bodies, not only status codes. After that, every merge to `main` deploys through `.github/workflows/deploy.yml`.
8. **Credentials sent to TA** on 5 December: a password-protected archive (`.env` and a credentials sheet) to Gabriel Ona by email, and the password in a separate email.

## Deployment Information

- **Live URL:** https://contentcollab.app/. Grafana: https://contentcollab.app/grafana/ (sign in with the operator account from the credentials sent to the TA; view-only).
- **Where it runs:** DigitalOcean Kubernetes, region NYC3, one node pool of two `s-2vcpu-4gb` nodes that may autoscale to three; Kubernetes v1.37.0. Files are in a Spaces bucket in TOR1. The cluster stays up through grading.
- **What runs there:** two to five API pods, two web pods, one worker, two PostgreSQL instances with the CloudNativePG operator, Redis, the Gateway pod, and Prometheus, kube-state-metrics and Grafana in their own namespace. The serverless function runs in DigitalOcean Functions, NYC1.

### Checks on the live system

Each check ran against https://contentcollab.app, and its raw output is kept in `docs/evidence/`.

| What | How | Result |
|---|---|---|
| The demo path works end to end | Two scripted runs: sign-in, upload, download, share, a live comment, the Operations page and the embedded Grafana | Every step passed in both runs. The comment reached the second user 57 and 58 ms after the post; the embedded dashboard showed data on five panels |
| A backup can be restored | A fresh dump from the nightly job, restored into a scratch database with `scripts/restore-check.sh` | Row counts equal in all 11 tables; the scratch database dropped; the live one only read |

## AI Assistance & Verification

Where AI meaningfully contributed: comparing options before a decision (the Gateway API after the ingress-nginx retirement, and the database failover options), drafting Kubernetes manifests, CI steps, scripts and tests, understanding library syntax, debugging, and reviewing changes before merge. `ai-session.md` keeps representative interactions in the course format.

One suggestion that was wrong, recorded in `ai-session.md` under spreading the API replicas across nodes: the AI proposed the right mechanism, a topology spread rule across nodes, but gave two wrong reasons: that the scheduler's default already allows a skew of 3, and that the soft `ScheduleAnyway` setting was needed for single-node minikube. The Kubernetes documentation and `kubectl get nodes` showed the real reason: the default spread scores nothing on nodes without a zone label, and the cluster's nodes have none. A CI check was written first, failed on the old manifests and passed with the rule.

How correctness was verified: tests written first and seen failing; an independent read of each change before merge; live checks kept in `docs/evidence/`; versions, flags and prices taken from the official source and dated in the build log.

## Individual Contributions

Counts from GitHub on 5 December: merged pull requests by author (`gh pr list --state merged`) and teammates' pull requests each person reviewed (`gh pr list --state all --search "reviewed-by:<login>"`).

- **Nabeegh Khan** (`@nabeegh-khan`): the cloud side and its integration: the DOKS cluster, Kustomize overlays, Gateway with HTTPS, PostgreSQL with its volumes, backup and second instance, the autoscaler and disruption budget; the CI/CD pipeline; monitoring and the Operations page; the worker, the serverless function and four web client panels (versions, comparison, sharing, upload); the test harness, evidence and build log. 96 merged pull requests; reviewed 19.
- **Eyrika Liu** (`@Oct31yrika`): the API's authentication and roles, shares by user and link, documents and versions with Spaces uploads, tags and metadata export, and share and mention e-mail; route tests for every response code; proposal section 1. 8 merged pull requests; reviewed 4.
- **Jyotiraditya Kale** (`@Jyotiraditya7`): the database schema and first migration, the Spaces storage module, threaded comments and mentions, the Socket.IO server with the Redis adapter and the web client's live-comments hook; proposal section 4. 8 merged pull requests; reviewed 2.
- **Milton Wang** (`@MWang-max`): the React skeleton served by nginx, PDF and image preview in the document page, proposal section 3 with the plan and responsibilities, the project introduction and additions to the final-report draft. 7 merged pull requests; reviewed 12.

## Lessons Learned and Concluding Remarks

A failure that is quiet is worse than one that is loud. The Operations page's request log sat empty for days because one read failed with a 406 error and the code dropped it silently. A check that fails first is worth more than one that passes: after a merge once left one test nested inside another, every fault gets a check that is seen failing before the fix.

We learned to click through the page as a user does, and not only call the API. A browser run of the demo found nine layout and wording faults that the API checks had passed.

We also learned to measure before claiming. After spreading the pods, the drain and the disruption budget needed several attempts before an in-cluster rolling restart lost no requests. Sixteen requests still failed at 150 requests per second while pods were added, so the claim is less loss, not none.

Real-time events must reach every API replica, which the Socket.IO Redis adapter does.

Finally, tools have to fit the cluster they run on. The Datadog agent did not fit the first 2 GB nodes, while Prometheus and Grafana did once the nodes grew. A single database pod limited our availability, so we added a second PostgreSQL instance.

## Video Demo

[ContentCollab demo video (Google Drive)](https://drive.google.com/file/d/1mC_KA_8J24k234IqPfi_7mr-bCGsvVyD/view?usp=sharing)

## Repository layout

- `api/`, `web/`, `worker/`: the three services; `functions/`: the serverless function
- `k8s/`: the manifests, with the minikube and DigitalOcean overlays
- `scripts/`, `tests/`: the cluster scripts and their checks
- `docs/`: decision records, build log, evidence, proposal, presentation and the long report

## References

1. Adobe, "Share PDF files for review", checked 6 November 2026. https://www.adobe.com/acrobat/features/share-and-review-pdfs.html
2. Hypothesis, "Social Annotation Tool for Higher Education", checked 6 November 2026. https://web.hypothes.is/
3. Kubernetes Blog, "Ingress NGINX Retirement: What You Need to Know", 11 November 2025, checked 4 December 2026. https://kubernetes.io/blog/2025/11/11/ingress-nginx-retirement/
4. DigitalOcean, "Managed Databases pricing", checked 4 December 2026. https://www.digitalocean.com/pricing/managed-databases
