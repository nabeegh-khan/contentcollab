# AI session log

Required by the ECE1779 project handout for the final deliverable: two to four AI interactions that meaningfully influenced the project. For each: the prompt, the response (trimmed or summarized if long), and one to three bullets on what the team did with it (what was useful, what was incorrect or incomplete, how it was verified, modified or replaced). Each of us appends our own entries under our name. Keep it to interactions that show judgment; routine wording help does not belong here.

Format per entry, from the handout:

```
## Session title (issue number)

### Prompt

### AI Response

### What Your Team Did With It
- ...
```

## Nabeegh

## Checking the 17 October architecture against current state (#16, #17), 21 October 2026

### Prompt

For each component in `docs/ARCHITECTURE.md` (DigitalOcean Kubernetes, ingress-nginx with cert-manager, Socket.IO with the Redis adapter across several API pods, PostgreSQL on a DigitalOcean Volume, Spaces), check the current documentation for anything retired or changed since the course material was written, say what several API replicas mean for Socket.IO, and estimate the monthly cost of the cluster on DigitalOcean.

### AI Response

ingress-nginx was retired in March 2026 with no further releases or security fixes; the Gateway API is the recommended replacement. Three options with trade-offs: the Gateway API with a maintained controller (supported path, new objects to learn), a DigitalOcean load balancer with its own certificate (fewest moving parts, path routing needs a second load balancer or a proxy), or keep ingress-nginx (most tutorials, unpatched). For Socket.IO, the Redis adapter relays broadcasts between pods but does not route connections, so a session needs affinity unless clients use WebSocket only, and the proxy idle timeout must exceed Socket.IO's 45 seconds. Cost about $46 a month for two nodes, a load balancer and a volume, control plane free.

### What Your Team Did With It

- Useful: the retirement was not known to any of us and it removed the ingress we had planned. The retirement date and the recommended replacement match the Kubernetes blog post linked in `docs/proposal/RESEARCH.md`, and the cost matches the DigitalOcean pricing page, checked before the cost split was proposed.
- Decision: keeping ingress-nginx was ruled out because unpatched software is not defensible in a Q&A; the two remaining options went into `RESEARCH.md` and two decision issues, and the 24 October meeting chose the Gateway API (#16).

## Socket.IO across API replicas (#17), 21 to 31 October 2026

### Prompt

What is the simplest way to run Socket.IO behind a load balancer with two or more API pods, given the Redis adapter is already in the design?

### AI Response

WebSocket-only transport on the client (`transports: ["websocket"]`), so round-robin balancing works and no session affinity is needed; sticky sessions are the alternative if the long-polling transport has to stay.

### What Your Team Did With It

- Not taken as given: on 24 October the team chose sticky sessions with the Redis adapter, because WebSocket-only drops the HTTP long-polling fallback that keeps clients connected on networks that block WebSockets, and kept WebSocket-only as the fallback if the Gateway controller cannot pin sessions.
- Incomplete: the answer did not consider whether our controller supports affinity at all. The 31 October check of the NGINX Gateway Fabric documentation found cookie-based session persistence is NGINX Plus only and an experimental Gateway API field, with only `ip_hash` in the open-source build, which breaks for users behind one shared IP. The decision went back to the 31 October meeting with that fact; the proposal records the 24 October decision as made, not implemented.

## Laying out the Kubernetes manifests (#32, PR #35), 31 October 2026

### Prompt

The course has covered Kubernetes in one lecture: Deployments, Services, persistent volume claims and the HorizontalPodAutoscaler. Our `compose.yaml` runs api, PostgreSQL and Redis locally with health checks and a named volume. How should the manifests be organised so minikube and DigitalOcean share one source without copying files, which probe and resource settings does each object need, and how do secrets stay out of the repository?

### AI Response

One Kustomize base with a `minikube` and a `doks` overlay: the overlays patch only what differs (replica count, image source, storage class, the Gateway). Each container gets a readiness probe, a liveness probe, CPU and memory requests and limits, a non-root user and a termination grace period so SIGTERM finishes work in hand. PostgreSQL is a StatefulSet with a volume claim template rather than a Deployment, because the pod name and its volume must stay paired across restarts. A PodDisruptionBudget keeps one API pod up during node maintenance. The ConfigMap mirrors `.env.example`; the Secret is committed only as `secrets.example.yaml` with placeholder values, and the real one is applied by hand. The deploy workflow builds and pushes the image on merge and skips the rollout while no cluster credentials exist; a CI job renders both overlays and validates them with kubeconform.

### What Your Team Did With It

- Beyond the lecture: Kustomize overlays, the StatefulSet, the PodDisruptionBudget and probe tuning were not covered in class, so each was checked against the Kubernetes documentation before use, and the manifests were written from this layout, then rendered with `kubectl kustomize` and validated with kubeconform against the Kubernetes 1.33 and Gateway API schemas; the same check runs in CI on every pull request.
- Corrected: a `PGDATA` override in the first draft was removed because `compose.yaml` lets the `postgres:18` image choose its data directory under the mounted volume, and the two environments must match.
- Found on minikube the same day: both api pods had been restarted once, because the liveness probe pointed at `/health` and failed while PostgreSQL was still starting. A dependency outage must not kill a healthy process, so liveness now checks only that the socket accepts connections and readiness keeps the dependency check. The autoscaler's `minReplicas: 2` had also overridden the overlay's single replica; the overlay now sets it to 1. The restart test passed: a row written, `postgres-0` deleted, the row read back from the recreated pod on the same claim.

## Test harness for the API (#38), 4 November 2026

### Prompt

Our API is TypeScript run as ES modules with tsx (NodeNext imports end in `.js`), and `server.ts` exports the app without listening. How do we run Jest and Supertest against it in CI with a real PostgreSQL and Redis, without adding a build step?

### AI Response

ts-jest with `useESM`, `.ts` treated as ESM, a `moduleNameMapper` that strips the `.js` suffix so imports resolve to the `.ts` files, and Node's `--experimental-vm-modules` flag in the test script. PostgreSQL and Redis as GitHub Actions service containers, with a `pg_isready` health check so the steps wait for the database, and `--runInBand` so tests that share a database do not interleave.

### What Your Team Did With It

- Changed: tests sit next to the file they test (`src/routes/health.test.ts`) rather than in a top-level `tests/` folder, because `tsconfig.json` sets `rootDir` to `src` and files outside it fail the typecheck; the layout in `api/README.md` was updated to match.
- Checked: the three tests (`/health` with both services up, the 404 error shape, the request counter on `/metrics`) were run locally against PostgreSQL and Redis before pushing, and lint, Prettier and the typecheck pass. With Redis stopped, the suite fails on test timeouts rather than at once (superseded 7 November: the suite now stops at once, see the entry below), which is why CI starts Redis as a service instead of relying on the client's reconnect.
- Kept out of the image: test files and the Jest config are listed in `api/.dockerignore`.

## Load test for the autoscaling extension (#69), 4 November 2026

### Prompt

For the autoscaling and high-availability extension in section 2.7, we need to step the request rate up against the deployed API and see when latency or errors climb, how many API replicas the HPA adds, and whether a rolling update under load drops requests. Can this be one script with no new dependencies, since the team runs it from different laptops?

### AI Response

A Node script using the built-in `fetch`: an open-loop request schedule at a fixed rate per step (so slow responses don't lower the offered load), p50 and p95 latency and the error rate per step, the ready replica count read with `kubectl` at the end of each step, and an optional mode that runs `kubectl rollout restart` halfway through a constant-load step and counts every failed request.

### What Your Team Did With It

- Checked locally against the API with PostgreSQL and Redis at 20 and 100 req/s (no errors, p95 10 and 22 ms); the replicas column shows "-" without cluster access, which is the intended fallback.
- Changed: the step-length variable is `STEP_SECONDS`, not `SECONDS`, because `SECONDS` is a built-in bash variable.
- Run on DigitalOcean on 6 November (two runs in `docs/loadtest/`, made with earlier versions of the script, see `docs/loadtest/README.md`). Added since: a check that the HPA can read CPU before a scaling run, a node-memory guard, and per-request failure and scaling logs.

## Review of the load test (#69, pull request #72), 10 November 2026

### Prompt

We reviewed our own load-test pull request against the diff, issue #69 and our practices, and checked each finding against the code before acting on it. We asked: where can this script report a clean result that is not true, and which columns can't support the conclusions we want to draw for the report?

### AI Response

Thirteen findings: a failed `kubectl rollout restart` was swallowed, so a rollout run could show 0 failed requests with no rollout; the rollout call blocked the request timer; "achieved req/s" was the rate requests were sent, not served; latency included failed requests; only 5xx counted as errors; bad environment variables produced NaN rows; p95 equalled the maximum for small samples; failures were timed when they ended; the Helm version check fell through to Helm 4 on any output; the CI job had no permissions or timeout; and the docs and the two committed CSVs no longer matched the script.

### What Your Team Did With It

- Checked each finding against the code and by running the script against a local stand-in server with no cluster before changing anything; all thirteen held.
- Changed: the rollout runs asynchronously and is waited on with `kubectl rollout status`; a failed or unfinished rollout is written to a `rollout` column and the run exits 1. New columns `sent_per_s` and `ok_per_s`; latency from successes only; any 4xx is a failure; nearest-rank percentiles; variables validated. Tests for the new helpers were written first and failed before the change.
- Kept: the two 6 November CSVs, labelled in `docs/loadtest/README.md` with the commit that produced them, instead of deleting them.
- Not covered: the rollout's success path needs the cluster, so it runs with the final measurements.

## Deploy pipeline and lecture 8 fixes (#59, #65, #70, #74), 4 November 2026

### Prompt

Lecture 8 says to use explicit image tags rather than `latest`, to name container ports, and to recover with `kubectl rollout undo`. Our cluster bring-up applied `latest`, our deploy workflow used a static kubeconfig secret, and the API waited for Redis before opening its port. What should change so a merge to `main` only ships tested code, the cluster never runs `latest`, and a bad release rolls itself back?

### AI Response

Render the overlay with the commit SHA substituted for `latest` and check the registry holds that tag before applying; name the port `http` and refer to it by name in the Service and probes; open the port before connecting to Redis so readiness, not a restart loop, handles the outage; call the pull-request checks from the deploy workflow; use DigitalOcean's doctl action with a kubeconfig that expires in 600 seconds; and roll back automatically when `rollout status` or a smoke check fails.

### What Your Team Did With It

- Checked against the sources: lecture 8 slides (p53-55, p67, p73, p76-81, p92, p106-111) and DigitalOcean's push-to-deploy guide, which uses `digitalocean/action-doctl` and `doctl kubernetes cluster kubeconfig save --expiry-seconds 600`. The static `KUBECONFIG` secret was dropped because a doctl kubeconfig authenticates through doctl itself.
- Tested: the API with Redis absent answered `/health` 503 and stayed up, then 200 once Redis started, in the same process; a CI step now repeats that against the built image. Both overlays render; the bring-up's registry check found the image for the current `main` commit.
- Kept as a condition: the smoke-and-rollback step runs only once a smoke URL is set, so deploys don't roll back before DNS and TLS exist.

## Gateway namespace fault and its CI check (#59), 4 November 2026

### Prompt

After bring-up the Gateway had no address in the `contentcollab` namespace, though every pod was running. Why, and how do we stop it happening again?

### AI Response

The Gateway and HTTPRoute were in `default`: a kustomization's `namespace` field covers only that kustomization's resources, and the DigitalOcean overlay adds the Gateway without setting one. Set the namespace in the overlay, add a CI step that fails when any rendered object other than the Namespace falls outside `contentcollab`, push the check before the fix so it can be seen failing, then move the live objects by creating them in `contentcollab` before deleting the copies in `default`.

### What Your Team Did With It

- Checked against the sources: Kustomize's `namespace` reference, the GitHub runner image list (yq preinstalled) and the NGINX Gateway Fabric v2.8.0 chart values, which is also where product telemetry, failing on every run, was turned off.
- Tested: CI failed on the check alone, naming `Gateway/contentcollab`, and passed with the fix. Recorded in `docs/BUILD_LOG.md`.

## Proposal freeze: review check and word budget (#9, #31, #33, #34, #66), 6 November 2026

### Prompt

The four sections are written and reviewed, and the file must be one Markdown document of at most 2,000 words, references included. My plan: merge each section's pull request with a merge commit so its author's history stays; check each section against every review comment, the handout and our architecture; fix what is open, naming the owner in each commit; trim my Section 2 to about 870 words without losing a table or handout item; and keep live updates as decided on 24 October. For each section, which review comments are still unanswered, which claims lack a source, and where can words go without losing a rubric item?

### AI Response

A list per section. Section 1: the tool claims had no sources, one citation pointed to a reference that did not exist, and the gap claim was too broad, because Acrobat's shared review and Hypothesis already offer live, anchored PDF comments. Section 3: nobody was named for a demo failure, the testing wording was generic, and the review rule disagreed with the README. Section 4: the ingress-nginx change and the reason behind the AI evaluation had been dropped. The response also suggested where to cut words in each section.

### What Your Team Did With It

- Checked against the sources, live on 6 November: the course handout (section requirements, the advanced-feature list, 2,000 words); Adobe's share-and-review page and Hypothesis's site for Section 1; and the NGINX Gateway Fabric 2.8 release blog and session-persistence docs, plus DigitalOcean's load-balancer docs. Those sources confirmed that cookie persistence is now open source but experimental. Sticky sessions stayed, and D12 records where affinity comes from.
- Not accepted as given: "closed per-seat services" for the competitors. Hypothesis's server is open source and Acrobat reviewers need no account, so Section 1 contrasts vendor-run services with a deployment we run and observe ourselves. The advanced features were set by the team: four committed, each with an owner, and backup and email as stretch goals.
- Counted: 1,970 words with table pipes and URLs removed (1,990 by `wc`); every reference is cited and every citation is defined.

## Spreading the API replicas across nodes (#69), 6 November 2026

### Prompt

The proposal says the API runs two replicas on two nodes for high availability, but on 4 November they landed on different nodes only by chance. My approach: state the rule in the architecture first, add a CI check that fails on the current manifests, then add the rule to the API Deployment, so the check shows it working. Which Kubernetes mechanism fits a Deployment that the autoscaler takes from two to five replicas on two nodes, and how do I check for it in CI?

### AI Response

Use a topology spread constraint on `kubernetes.io/hostname` with `maxSkew: 1` rather than required pod anti-affinity, which allows only one pod per node and would leave extra replicas and the rolling-update surge pod Pending. Prefer `ScheduleAnyway`, and add `matchLabelKeys: [pod-template-hash]` so each rollout revision spreads on its own. In CI, render both overlays and assert the constraint with yq. The first draft gave two wrong reasons. It said the scheduler's default allows a skew of 3, and that `ScheduleAnyway` was needed for single-node minikube.

### What Your Team Did With It

- Checked against the sources: the Kubernetes topology spread and node assignment pages, live on 6 November. The default spread does not score nodes missing a zone label, and `kubectl get nodes` showed our nodes have none, so the real reason is stronger than the first draft's. The `ScheduleAnyway` reason was corrected to a drained or lost node, because with one node the skew is zero either way.
- Tested: the check was pushed first and failed in CI (run 42286395192); with the constraint it passed (run 42287294841). An independent review also made the check assert `ScheduleAnyway` and the hash, which it had let slip.
- Left open in the pull request: `ScheduleAnyway` is a preference, and spreading is not rebalanced after a scale-down.

## Component diagram after the advanced-feature change (#69), 6 November 2026

### Prompt

Section 2.7 now commits four advanced features, but the diagram still shows two generic "Advanced feature" badges and "2 replicas". My plan: rename the existing badges to Security and CI/CD, add Real-time on Redis and Auto-scaling on the api in the same style, show the autoscaler's range on the api box, and re-render the PNG at the same size without changing the proposal text. Where do the new badges and the longer api title fit without covering lines or text?

### AI Response

At 21 px the new api title measures 357 px against a 270 px box, so widen the box to 330 px around the same centre and set that title at 18 px. Put the two api badges side by side, left of the line that leaves the box at x = 885. Move the Redis badge inside the cylinder top, because on the rim it would cover the arrowhead from the api. Size each badge to its text with the old badges' padding.

### What Your Team Did With It

- Measured rather than estimated: text widths came from the browser's own font metrics, and a script over the rendered SVG checked for overlapping text, badges covering other labels, and titles outside their boxes. It found none.
- Looked at the rendered PNG: every label is readable. The Gateway arrow still ends on the api badge, as it did before.
- Kept as it was: the image paths and captions in the README and the proposal; the proposal text and word count did not change.

## The autoscaler that could not read CPU (#69), 6 November 2026

### Prompt

Before running the load test on DigitalOcean I checked the HPA, and it showed `cpu: <unknown>`. My approach: record the cause and the fix in the architecture first, put the install in a pinned script rather than a dashboard click, and make the load test refuse to run while the autoscaler is blind, with a test written before the code. How should metrics-server be installed on DOKS, and how do we tell from the HPA's status that it is really reading CPU?

### AI Response

Install the upstream metrics-server chart at a pinned version, with the same two replicas and verified kubelet TLS that DigitalOcean's own Marketplace stack uses. Treat the HPA as ready only when its AbleToScale and ScalingActive conditions are True and a CPU utilization is reported. Build the test fixture from the live status, and have the load test stop on a real kubectl error but continue with a warning when no cluster is reachable.

### What Your Team Did With It

- Checked against the sources: DigitalOcean's HPA guide, the chart's Chart.yaml at tag 3.14.0, the metrics-server compatibility table (Kubernetes 1.34 and later) and DigitalOcean's Marketplace stack, which installs the same chart unpinned.
- Tested: the readiness test failed in CI before the module existed (run 42296688552) and passed after it (run 42297775626). On the live cluster the check reports `FailedGetResourceMetric` and the load test refuses to start.
- An independent review caught that `--atomic` is deprecated in Helm 4, that PowerShell's `bash` is WSL rather than Git Bash, and that any kubectl failure let the load test continue. All three were fixed. Kubelet TLS on our cluster remains unverified until the install runs.

## Proposal file renamed to the Quercus name, 7 November 2026

### Prompt

Rename `docs/PROPOSAL.md` to `docs/proposal/ECE1779_Team22_Project_Proposal.md`, the exact file every member submits on Quercus, without changing a byte of its content. Update every link in the repository, confirm the strict word count is still 1,999 and the sha256 still begins `d35d288f`, and push one commit to main under the docs rule.

### AI Response

Used `git mv` so Git records a rename rather than a delete and an add, updated the six links (the README tree and the 17, 24 and 31 October minutes), searched the whole repository for the old name, and compared the moved file with the committed one: the same 13,876 bytes and sha256, and 1,999 words once URLs, table rules and pipes are removed. Pushed as one commit, `dcd3786`.

### What Your Team Did With It

- Checked: `git grep` for the old name finds nothing; the raw GitHub URL for the new path answers 200 with 13,876 bytes; the word-count method is the one used for the freeze on 6 November, reproduced from its recorded totals.
- Kept: the content, byte for byte. Only the file name and the links changed.
- Open: the 6 November comment on #79 still names the old path at `d47d567`; it points at the same content.

## Test harness that says what is missing (#38, PR #71), 7 November 2026

### Prompt

A teammate ran `npm test` in `api/` and got three failures: a 5 s hook timeout and repeated empty `redis:` error lines. CI is green on the same branch. Explain the difference, answer the teammate, and make the suite fail with a clear message when the services it needs are not running, writing the test before the code.

### AI Response

The tests need a real PostgreSQL and Redis; CI starts both as service containers, the laptop had neither, and the Redis client's reconnect loop ran until Jest's hook timeout. Three defects were on our side: the test's comment named a compose service that does not exist, `compose.yaml` publishes neither port so no one-command local run existed, and the failure hid its cause. Proposed a 1 s TCP reachability check before the first test that names the service, host, port and the start command, a `compose.test.yaml` override that publishes both ports on localhost with the CI credentials on a separate volume, and Jest defaults for the connection variables.

### What Your Team Did With It

- Checked against the sources: Docker Compose "Merge Compose files" (volumes merge by mount path; environment and ports override) and the Jest `setupFiles` option, both read on 7 November.
- Tested: the reachability test failed in CI before the module existed and passes after it; the full suite passes locally against the override and in CI; with Redis stopped the suite now stops at once with `Redis unreachable at localhost:6379` and the compose command.
- Replied to the teammate with the cause and the command, and corrected the first reply the same day because its command did not publish the ports.


## Test harness names a refused credential (#38, PR #71), 7 November 2026

### Prompt

A teammate ran the suite with the compose override and got `bind: address already in use` on 127.0.0.1:5432; `/health` then answered 503 and one test failed. Explain it, answer the teammate, make the suite name the cause with the test written first, and have the change checked independently before it merges.

### AI Response

Their own PostgreSQL holds 5432, so the test container never started; the reachability check passed against that server and the test credentials were refused, which `/health` reports only as a 503. Proposed one `SELECT 1` before the first test that fails with host, port, user, database and the `TEST_DB_PORT=55432` remedy. The independent check added that network errors must keep the start-the-services message and that the query needs a timeout, and found a practice ID that does not exist.

### What Your Team Did With It

- Test first (failing in CI on 5931cef), module after; four cases covered (credentials accepted, refused, nothing listening, a server that never answers); 11 tests pass locally and in CI.
- Six findings from the independent check (misleading message on connection refused, missing public record, the practice ID `NET-2` that is CON-7, an unmentioned red CI run, the shared Compose project, no timeout) were fixed, then its re-check found that the timeout left a connect pending in the pool; fixed with a probe client of its own and a fourth test, and re-checked clean before the merge (3c53210).
- Replied to the teammate by editing the morning's comment, under the same-day rule.


## Deploy path pinning, rollback and named port (#82), 7 November 2026

### Prompt

Fix three deploy-path gaps from the Lecture 8 review: pin the image to the commit SHA before `kubectl apply -k`, with no `:latest` left in `k8s/`; undo a failed rollout of the API and the worker; name the API container port `http` and use the name in the Service and both probes. Test first, one issue, one PR, independent check at the end.

### AI Response

Wrote a stdlib test that renders the overlays and reads `deploy.yml`, ran it red (9 of 9 failing), then changed the manifests, the deploy step and the bring-up script. Chose a placeholder tag over a tagless image name because Kubernetes reads a tagless name as `latest`. The rollback loop undoes each failed Deployment and still fails the job.

### What Your Team Did With It

- The test failed on the old files and passes on the new ones; the workflow step itself cannot run until cluster credentials exist (#76), and this is stated in the build log.
- A regex edit left a control character in `deploy.yml`; the rollback test caught it and it was fixed before the commit.
- 10 November: the `deploy.yml` part of this work reached `main` through #76, so it is no longer in this PR's diff; the test's workflow checks were tightened after a review showed they passed on a broken rollout step (see the build log, 7 November entry, update of 10 November).
- 11 November: before merge we tested the Service change on a throwaway k3s cluster and found that switching `targetPort` to the name in the same apply would leave no routable endpoint during the first rollout; the Service keeps the number for now, with a test that fails on the named version (build log, update of 11 November).

## Datadog install reviewed and hardened (#27, PR #61), 8 November 2026

### Prompt

PR #61 had no review three days after it left draft. Bring it up to date with main, run every CI check locally, review it, fix each real finding in its own commit, check whether Datadog still fits the architecture, and prepare the self-review note and the merge.

### AI Response

Datadog still fits: the proposal and the diagram name it, but D6 still said Prometheus and Grafana. The review found an unpinned chart, a swallowed `helm repo add` failure, no wait for the agent, a silent skip, the API key in a process argument, no check that the key and site are right, a scrape setting that did nothing, kubelet TLS verification turned off without a source, and a step order that hid the Gateway address. An independent check of the result added the chart's unused operator, discovery and APM containers, the memory arithmetic, a missing timeout, and that server-side apply with kubectl's default field manager still keeps the annotation holding the key.

### What Your Team Did With It

- Merged main into the branch and kept only the Datadog lines in the two conflicted files. Fixed each finding in its own commit (pinned chart 3.269.1, `--repo`, `--wait`, key through stdin into a server-side-applied Secret with its own field manager, `GET /api/v1/validate` on `DATADOG_SITE`, unused chart parts off, cluster-agent requests).
- Tested the install step with stub `kubectl` and `helm` and real `curl`: skip, wrong key (Datadog 403), unknown site (HTTP 000), valid key never in a process argument. shellcheck clean; CI green.
- Corrected D6 on main and recorded the memory arithmetic as a stated risk. The merge waits for the review window, which ends 9 November at 10:08am.

## Gated deploy rebased and made compatible with the image pinning (#70, PR #76), 8 November 2026

### Prompt

PR #76 was stacked on #71, which was squash-merged, so it conflicted with main in seven files. Rebase only its own commit onto main, make its `deploy.yml` compatible with #83 so neither undoes the other, run the checks, review and fix it, rewrite the description and request review.

### AI Response

#76 had one commit of its own, on #71's first commit, so `git rebase --onto origin/main` left only `ci.yml` and `deploy.yml` changed. Proposed taking #83's rollout step as written and adding the checks before the build, short-lived doctl credentials, one rollout at a time and the smoke check. The review found practice IDs that do not exist (DEP-12, DEP-13), silent green runs when the token or `SMOKE_URL` is missing, undo loops that stop before the worker, no check that the pinned image reached the Deployment, a credential that can expire before the smoke rollback, and stale text about the old secret.

### What Your Team Did With It

- Rebased, then fixed each finding in its own commit; the second review pass found that an unreadable image ended the step, which a stub test case showed failing before its fix.
- A stub test of the rollout and smoke scripts under `bash -e` passes nine cases (four failed before the fixes); #83's own deploy test passes 9 of 9 on the two branches combined; CI green.
- Wrote the merge order (#83 first) and the exact conflict resolution into the description; review requested from a teammate, due 11 November.

## Redis-down start reviewed: /health answers at once and the reconnect is tested (#65, PR #75), 10 November 2026

### Prompt

Our fix for #65 opens the port before connecting to Redis. We reviewed it against the diff, the issue and our practices, and checked each finding against the code and the node-redis 6.3.0 source before acting. We asked: with Redis down, what does the kubelet actually see from /health, does the CI step prove Redis was the cause, and does the same process recover when Redis returns?

### AI Response

Eight findings. The main one: with Redis down, a ping waits in the client's offline queue for its 5 s command timeout, so the readiness probe (1 s default) times out instead of reading the 503. The other seven: the CI step accepted any 503 although the job has no Postgres, so it only proved the port was open; no curl or job timeout; the reconnect was claimed but not tested; no unit test covered the ping while Redis is down; every retry was logged (about one line every 2 s); the `.catch` message said "first connect failed" when, with the default retry strategy, connect() keeps retrying and does not reject; and a CI comment said the Redis service was there for a check nothing made. A second, independent pass found one more: once a command is written to the socket it has no timeout, so a paused Redis could still hold /health past 1 s.

### What Your Team Did With It

- Measured before changing anything: a ping to a closed port took 5009 ms; with a readiness guard, under 1 ms.
- Wrote a Jest test first (fails with "Exceeded timeout of 5000 ms"), then made `pingRedis` return false at once while the client is not ready.
- The CI step now reads the body within 1 s, then starts Redis on the API's port and requires `"redis":"ok"` from the same container with no restart. Run locally on a Docker network: passes on this branch, fails on the PR's previous head and on main.
- Errors are logged once per outage, with "connected" or "connected again" when Redis is back; the reworded `.catch` says when it can fire and what follows.
- For the paused Redis: a second test first (a ping that never settles), then a 500 ms limit on the ping. Against a real Redis under `CLIENT PAUSE 3000`: false in 501 ms, true again after the pause.

## Self-review of three cloud PRs while teammates build the core (#27, #55, #82; PRs #61, #62, #83), 10 November 2026

### Prompt

The 7 November meeting put the schema and core features ahead of reviews, so PRs #61, #62 and #83 were past their three-day windows with no review. Nabeegh's approach: bring each branch up to date with main, have it reviewed from the diff, the issue and the practices only, check every finding against the code before acting on it, fix the real ones test first, rerun every check, and record a self-review on each PR without merging. AI was used for the merges, the reviews, the fixes and stub tests, and the independent checks.

### AI Response

#61 (Datadog): the cluster agent could list every Secret in the cluster through two default ClusterRoles, every pod's logs went to Datadog, a rotated key never reached running agents, and `DATADOG_SITE` was unchecked. #83 (image pinning): the workflow tests passed on broken rollout steps (13 of 22 deliberate breakages at the first check), the bring-up pin check missed tagless, digest and hyphenated images, practice IDs cited rows that do not exist, and a Deployment left on the placeholder tag was never undone. #62 (smoke and alerts): `smoke.sh` could not pass against the deployed URL, accepted the Gateway's 404, and failed on a large `/metrics` body; `alerts.sh` left a rebuilt cluster without alerts.

### What Your Team Did With It

- Each fix came with a check that failed before it: a `helm template` render check, stub tests of the bring-up steps and of both scripts, and 52 changed copies of `deploy.yml` run against the test. Limits the test cannot see are written in the build log.
- Every round went back to a fresh reviewer until it came back clean. Later rounds caught an undo placed so it could go back one revision too far (fixed before the branch was pushed) and loose wording in the build log (corrected on `main`).
- One check by mistake ran the real `doctl` against the team account; DigitalOcean refused the only change it tried, and a read-only listing confirmed nothing was created. The test harness now refuses to run unless its stubs are the ones on PATH.
- Decisions went into ARCHITECTURE D6 and the build log on `main` before the branches were pushed. The PRs are not merged: that, and removing the requested reviewers, waits for Nabeegh.

## Bring-up script checked against current versions and made safe to re-run (#54, PR #94), 11 November 2026

### Prompt

Issue #54: the DOKS bring-up script (Gateway controller, cert-manager, the kubeconfig secret for CI). Check every component version and install path against kubernetes.io, DigitalOcean, cert-manager and NGINX Gateway Fabric docs first. Record the architecture choice in ARCHITECTURE.md and PRACTICES.md. Then harden the script with tests for re-runs, missing variables and a certificate that is not issued. Dry run only; no cluster created or deleted.

### AI Response

The pinned cert-manager (1.19) had reached end of life, and cert-manager 1.21 supports Kubernetes up to 1.36, while an unpinned DOKS create gets 1.37. cert-manager's guide recommends upgrading one minor version at a time, and the setting that enables Gateway API support changed name in 1.21. The running cluster is on 1.37 with cert-manager 1.19.2. DigitalOcean's documented CI pattern is a token plus a 10-minute kubeconfig, not a stored kubeconfig. Proposed changes: checks before any change, a dry-run mode, a stepwise cert-manager upgrade, a certificate wait with cert-manager's status on failure, and stub-driven tests.

### What Your Team Did With It

- Kept the token pattern the deploy workflow already used and recorded why in D13. Recorded the version pins with their sources, and kept the running 1.37 cluster: rebuilding it is the cluster owner's decision.
- Pushed the tests before the fix so CI showed them failing (11 of 13), then fixed the script.
- An independent review of the fix found three gaps (a certificate never created was reported as not issued, the worker rollout was not waited for, the Datadog path was untested in dry runs). Each got a test that failed first, then a fix.
- Ran the dry run against the real cluster and checked that nothing changed. The live upgrade and the CI token wait for Nabeegh.

## Schema contract test for the #37 checklist (#77), 11 November 2026

### Prompt

The schema in #37 carries every promise the proposal makes about data, so we wanted a CI test that fails when one goes missing. We asked for a test written against the #37 checklist and PR #88's migration, shown failing on a bad migration first, with its own claims mutation-tested by someone who had not written it.

### AI Response

A catalog-query checker with 13 checks, scratch databases for isolation, a bad-migration fixture and 15 single-promise changes. A fresh reviewer then changed the checker and the schema and found false passes: a role CHECK of `OR true` or `NOT IN` passed because the check compared quoted text, column types were not checked, any identity column counted as "increasing", and any table named like a mentions table passed.

### What Your Team Did With It

- Replaced the text comparison with a probe on a temporary copy of `shares` inside a rolled-back transaction (four roles accepted, seven other values refused), added type, step, cycle and per-version checks, and grew the change list to 38 rows, each run on #88's migration.
- Ran the test on the bad migration first (it failed, listing the six broken lines), then on #88's (43 of 43), and a second review round before opening the draft PR.
- Kept the one item not fixed (`EXISTS` can never be null, so a null guard has nothing to catch) out of the code and in the log.

## CI checks for the migration, the web image and the cloud manifests (part of #70, PR #99), 11 November 2026

### Prompt

The reviews of #88 and #86 promised four CI additions: kubeconform at a supported Kubernetes version, a migration up/down/up step, a web image build and a render check for the infra overlay and migrate Job. We asked for them as small scripts with tests written first, each shown failing on a deliberately broken input, and an independent review before pushing.

### AI Response

Three shell scripts with stub-driven tests (17), workflow changes that skip while the inputs are missing, and local runs against a real Postgres 18 and the real files from #88 and #86. A fresh reviewer then found that the workflow wiring was untested (7 of 7 changed copies passed), that a `yq | grep || true` hid a yq failure, and that the placeholder check missed digits.

### What Your Team Did With It

- Added a test that pins the workflow wiring and killed all of those changes, moved yq output to a file, widened the placeholder check, and re-ran everything.
- Showed the checks red then green on a runner with a throwaway branch (closed afterwards), and wrote the limits into the PR and the build log: skips that never expire, no check that `down 0` empties the history, a build-only web job.

## A rolling update that drains its pods, and a check that counts failed requests (#69, PR #103), 11 November 2026

### Prompt

Issue #69: prove that the API scales under load and that a rolling update drops no requests. Check the current Kubernetes documentation for the autoscaler, rolling updates, disruption budgets and pod shutdown, record the decision in ARCHITECTURE.md first, then add what is missing, a script that restarts the API under load and counts failed requests, and prove it on a cluster. The local cluster run was stopped for lack of memory, so the proof moves to the DOKS cluster after the rebuild.

### AI Response

The autoscaler, the disruption budget, `maxUnavailable: 0` and the readiness probe were already in the base manifest. The gap is shutdown: the endpoint removal runs alongside SIGTERM, and the API refuses new connections on SIGTERM. Proposed a 10-second `preStop` sleep (the built-in sleep handler, stable since Kubernetes 1.34) as a kustomize component, and a script that runs k6 inside the cluster. A local run showed `/health` fails under load with no rollout, so the script targets `/metrics`.

### What Your Team Did With It

- Wrote the decision into ARCHITECTURE D14 before the code, and corrected it when the plan changed (no local run) and when a review showed two of its claims were wrong: the 25% defaults already come to 0 and 1 for two replicas, and the memory risk was understated.
- Pushed each batch of tests before the code that satisfies it, so CI showed them failing: 4, 5 and then 6 cases. One case passed on the runner for the wrong reason (it matched bash's wording of an error) and was rewritten to check behaviour.
- An independent review found three ways the script could report a pass by mistake; each got a failing test first, then a fix.
- Did not run anything on the cluster: it does not exist yet. The demo page says so and lists what is unverified, and the pull request stays a draft until the numbers are in.

## PRACTICES alignment with the API contract, and lecture 9 rows (#104), 11 November 2026

### Prompt

`docs/engineering/PRACTICES.md` API-4 still described offset pagination with a `total`, while `docs/API.md` defines cursor pagination, and a review on #93 had promised to bring the row into line. Lecture 9 had just been posted. We asked for the row to match API.md with an honest source, for one row per lecture 9 practice with page citations, and for a list of what the manifests and code now miss, with no code changes.

### AI Response

A rewritten API-4 and seven new rows from all 98 pages of lecture 9. It found that no lecture or assignment sets a pagination scheme, so the old A1 citation was wrong. It also found one gap: the database volume's Delete reclaim policy, which it opened as #104.

### What Your Team Did With It

- Had the change checked by a new reviewer each round, one who had not written it or seen the earlier rounds, until a round came back clean. Each round checked the slides, the handouts, the manifests and the DigitalOcean and Kubernetes documentation. They found a blank line that broke the API table, a wrong cause for volume loss on cluster teardown (the `--dangerous` flag in `cluster-down.sh`, not the reclaim policy), planned work worded as done, an unsupported A2 citation, and a sentence about the cluster that went stale while the change was being checked. All were fixed before the commit.
- Left out of this change, and logged as open: an inconsistency inside `docs/API.md` (the API slice's file) and two older rows that no longer agree with the contract.

## PRACTICES rows for lectures 1, 7 and 9, page numbers rechecked (#105, #106), 11 November 2026

### Prompt

The lecture 9 rows had been cited against the 98-page note-taking PDF, while the team keeps the full slides. Lecture 7 had no rows and lecture 1 only two. We asked for every page of the three decks to be read, the lecture 9 citations to be checked against the full slides, rows to be added with page citations, and one issue to be opened for each real gap, with no code changes.

### AI Response

A page map between the two lecture 9 files (two slides are split over two pages in the full version, so citations after p9 move by one, and after p37 by two), corrected citations, six new rows (INF-18 to INF-21, PRC-5, PRC-6) and lecture 1 and 7 pages added to existing rows. It found two gaps: migrations are not required to keep the old API version working during a rolling update (#105), and local scripts do not check the kubectl context (#106).

### What Your Team Did With It

- Checked each new row against the manifests and scripts before writing where it applies, and dropped lecture 1 citations the slides did not support (for "demo live", "pay for what you use" as a reason to destroy resources, and contribution read from Git history).
- Had the change checked by reviewers who had not written it, a new one each round, and fixed what they found (a migration Job described as existing when it is only planned, a script listed as calling kubectl that does not, a row still placing the cluster in Toronto after the move to nyc3) before committing.

## Two more review passes on the request log and the monitoring scripts (#55, PR #102), 11 November 2026

### Prompt

PR #102 (JSON request logs, bounded metric labels, the error-rate check and the memory-headroom script) had one review. Before it can merge we asked for two more independent passes, the second by a reviewer who had not seen the first: every test shown failing without its change, the error paths (no data, bad input, crash), the log format and label bounds, and every claim in the PR and in D18. Each fault fixed test-first; nothing pushed until the second pass was clean.

### AI Response

The first pass found about thirty items. The most serious were silent all-clears: a node with no reading counted as 0 MiB used, a failing probe below the minimum reported as fine, unreadable lines dropped, a late server error logged as the client aborting. It also found tests that passed with the feature removed and a CRLF README. The second pass found no code fault that blocked a push, but it did find plain-text startup lines, untested bounds, environment-dependent tests and several doc claims that were wrong or stale.

### What Your Team Did With It

- Wrote a failing test for each finding before the fix, in five rounds, and added checks that would have caught the late faults: line endings read from git's index, `--tail=-1` in every documented command, and the logger's output parsed by the check itself.
- Brought the error bodies in line with our own API contract (`code`), made both scripts exit 2 instead of reporting all clear on bad input, and ran the real server with Redis paused to see the alert fire.
- Corrected D16, D18, RESEARCH and the demo page where they had gone stale after the cluster rebuild. Left the architecture diagram and the submitted proposal's Datadog line unchanged.
- Rejected one suggestion: counting aborted requests as failures. They get their own column instead, because a closed browser tab is not a server error.

## The bring-up script follows the rebuilt cluster (#54, PR #94), 11 November 2026

### Prompt

The bring-up script on #94 creates the cluster without `--ha`. Make it create without the paid high-availability control plane and with node autoscaling. Then make it match the rebuilt cluster: its node pool and version, the region and context read from the cluster (nyc3), and the Gateway API CRD opt-out that DOKS 1.37 needed. Write the tests first, record the decision in D13 with sources, and re-check the CI/CD evidence page against the Actions API.

### AI Response

Checked DigitalOcean's doctl reference, its high-availability how-to, its pricing page and its Gateway API guide. Omitting `--ha` turns HA on for 1.36.0 and later, at US$40 a month, and it cannot be turned off. The opt-out for DOKS-managed Gateway API CRDs is the annotation `doks.digitalocean.com/install-policy=external` on each CRD. Proposed `--ha=false`, autoscaling bounds checked before any call, the rebuild's defaults, the context taken from the cluster's own region, and the annotation step before the CRD apply, each with tests. Every run, duration and count on the CI/CD evidence page matched the API.

### What Your Team Did With It

- Committed each batch of tests before its fix: 2 of 30 failed, then 6 of 36. All pass now.
- Did not set the node pool defaults until the rebuild recorded its actual values, then copied them from that record.
- An independent review found a test that could not fail on one of its claims, a missing default test and a misleading sentence in D13. All three were fixed before the push.
- A second review of the final change found an untested warning, a stale paragraph in D13 and two inaccurate sentences in the build log, one of them saying a lint tool was unavailable when it was not. All four were fixed before the push.
- Noted the deploy path-filter gap on #70 instead of editing `deploy.yml`, because another open pull request changes that file.

## The rollout check reads the rebuilt cluster, and its first live run (#69, PR #103), 11 November 2026

### Prompt

The cluster was rebuilt in nyc3 with one 4 GB node that autoscales to two. Make the rollout script and the demo page read the context and the node limits from the cluster instead of assuming the old Toronto context or two nodes, so the memory check works for one 4 GB node, with tests first and two independent reviews. Then, once the site serves HTTPS on the new cluster, run the scaling and rollout steps and record the numbers.

### AI Response

Proposed printing the context, the nodes and the node autoscaler's bounds read from the cluster, and replacing the 90% memory limit with a check in MiB: every node must have room for the load generator's memory limit plus the extra API pod the rollout adds, read from the Deployment. Wrote failing tests first for each change. Ran the live steps: rollouts under load inside the cluster dropped nothing with or without the drain; through the public URL a rollout lost 28 of about 6,000 requests while the control lost none; the HPA scaled 2 to 5 and back to 2 after five minutes on one node.

### What Your Team Did With It

- Kept a percentage out: 10% of a 4 GB node is less than the load generator may use.
- Four review rounds found real gaps (a full node let through when another had no metrics, an ignored override, a stale design note, an octal surge value); each got a test that failed first. After our verification rule changed to two full passes plus one delta check, the extra rounds were stopped there.
- Recorded the public-URL failures as an open question rather than claiming the drain fixed them, and noted that the scale-out to five came from the rollout script's own load, before the stepped test started. A review of the write-up corrected the burst spacing and two statements about what the watch file showed, and the HPA's events were saved as evidence.

## Pull request reviews before the checkpoint, and the migration Job (#117), 13 November 2026

### Prompt

Before the 14 November checkpoint: review the pull requests waiting on the cloud slice (#85, #86, #88, #111, #114, #116) against our review criteria, with each draft checked by a second, independent review before posting. Then build what the cloud slice still owed the core path: something that runs the schema migrations on the cluster before each rollout, tests first.

### AI Response

Drafted each review with file and line findings and checked each draft separately. For the migration, proposed a Kubernetes Job per commit, run from `deploy.yml` between the cluster login and the rollout, skipped while there are no migrations, deleted and recreated on a re-run, with a wait that fails the run before any pod changes, inside the ten-minute cluster login; wrote the tests first.

### What Your Team Did With It

- The second check corrected three findings before the reviews were posted, and fixed wording in others: the deploy and Kubernetes changes in the auth pull request came from an old schema commit, not its author; a draft said updating from `main` would bring in a column that the schema pull request does not yet have; and a cursor fix was incomplete.
- Found after approving the schema that it still lacks the revert column agreed on 12 November; posted a correction on the pull request asking for a second migration rather than withdrawing the approval, so the schema and auth are not held up.
- Kept the migration Job out of the teammates' pull requests and in our own deploy scope, built on the open image-pinning pull request because both change the same step.
- Committed the tests before each change (12 of 26 failing, then 1 of 27, twice) and applied the review's findings: the failure branch also prints the Job's status and its pod's events, since the deadline terminates the pod and a pod that never started has no log.

## DigitalOcean project, Spaces bucket and the app Secret (#53), 11 November 2026

### Prompt

Prepare issue #53 without touching the account: check Spaces pricing and access-key rules against DigitalOcean's documentation, then write the manifests, scripts and docs for the DigitalOcean project, the bucket and the app Secret. The Secret stays a template with no real values (base64 is not encryption, SEC-10); anything that needs a token or a key becomes a command for Nabeegh to run; the storage and schema work in #88 and #89 is read, not edited.

### AI Response

Spaces access keys can only be created in the Control Panel and the CLI cannot create a bucket, so the plan is a project script, a runbook for the two Control Panel steps, a script that proves the key, and a script that makes the Secret without a file. Reading the code turned up two problems: client-side `kubectl apply` of a filled-in Secret copies every value in plain text into an annotation (the minikube steps did, and `cluster-up.sh` still does), and the migration Job in #88 gives its init container the whole Secret, including the storage keys. Running the scripts for real, against throwaway local servers, found two faults the stub tests could not: a Windows temp path the AWS CLI cannot open, and a loop variable that overwrote a function's local in bash.

### What Your Team Did With It

- Wrote the decision, the options not taken, the cost and the sources into the build log before any script; wrote each test first (the template check failed on the old template, the 24 script tests failed with no scripts) and checked the tests with ten deliberate breakages of the scripts, one of which got through and now has a test.
- Ran `spaces-verify.sh` with the AWS CLI against a local S3 gateway and `app-secret.sh` with kubectl against a local k3s cluster, using made-up keys and the cluster's own kubeconfig, never the account or the DOKS context. Nothing was created on DigitalOcean: the project, bucket, key and Secret are commands and Control Panel steps for Nabeegh to run (`k8s/README.md`).
- Changed `cluster-up.sh` to call the new script, then dropped that change: the open PR #94 rewrites the same file and its tests would break. The follow-up is written down for after #94 merges.
- Read #88 and #89 without editing them. The one point for #88 (its init container should read `DB_USER` by key) is in the build log, and a new test reports it once both are merged.

## Re-reviews before the checkpoint call and the CI signing-key fix (#127), 14 November 2026

### Prompt

Before the 3:30pm checkpoint: unblock CI for the auth and shares pull requests, re-review both against our criteria after their author's fixes, answer the web skeleton's open questions, and update the demo page and meeting agenda from the current state.

### AI Response

Traced the red `docker` job to CI starting the API image without a signing key, proposed a test-only value on both `docker run` lines with a check that fails first, drafted the re-reviews and the web comment, and drafted the agenda and demo updates.

### What Your Team Did With It

- Kept the fix in CI, our own scope, and left the auth code alone; the check was committed before the fix and failed first.
- An independent check of the review drafts corrected one wrong claim (a merge conflict on the web branch that Git does not produce) and changed the shares review from an approval to a comment, since the branch still carries the auth branch's broken Compose line until auth merges.
- Found in re-review that the auth branch's new Compose line stops `docker compose up` and that four docs files on it are older copies; both are asked of the author, not changed by us. Deferred items went to #129 and #130.

## Pre-freeze audit and review fixes, 18 November 2026

### Prompt

Audit every open issue and pull request against a demo that shows every core requirement, sync the board, give each stale or blocking teammate item a dated note, and bring our own pull requests that were past their review window to ready, each through an independent review and test-first fixes.

### AI Response

Wrote the audit and the critical path (auth, storage, the second migration, documents, shares, then the web pages), drafted the dated notes, ran one independent review per pull request, proposed each fix with a test that failed first, and ran a second check of the fixed lines.

### What Your Team Did With It

- Kept every fix in our own pull requests; teammates' work got comments only. The migration #116 needs was asked of its owner on #88, not built by us.
- The reviews found real faults, each fixed only after a failing test: a missing contract row for a public endpoint, a character gap in the diff's size cap, model text reaching an error message, and foreign keys that PostgreSQL 18 can leave unenforced.
- Caught our own mistake: the note on #88 first said to drop a constraint that the 12 November decision keeps in a partial form; corrected the same day, and the schema contract now accepts exactly that form.
- Closed two draft pull requests that the demo does not need instead of rebasing them before the freeze.

## Merge conflicts after the auth merge, 18 November 2026

### Prompt

The auth pull request has merged and five of our pull requests now conflict with main in the API's server file. Merge main into each, keep both sides, run the checks, and hand back the merge commands.

### AI Response

Merged main into each branch and resolved `server.ts`, keeping the auth mount, the startup key check and the new 404 body together with each branch's own route. For the request-log branch, it found that its error handler would answer the auth routes' errors with 500, wrote tests for those errors before changing the handler, then combined the two handlers. An independent check reviewed each resolution.

### What Your Team Did With It

- Pushed the handler tests before the fix: CI failed 16 tests, 12 of them the auth pull request's own. So the merge alone would have broken sign-in error answers, and the fix brought the suite to 155 of 155.
- Checked the merge order before handing it over, and found that squash-only merging means three of the five branches need one more merge of main after their predecessor lands. The hand-over now lists only the two that merge cleanly, plus a short task for the other three.
- Corrected a merge message that implied the auth mount protects a later route. Auth is applied per route, and the compare route stays behind its feature flag.

## Migrations that keep the previous release working, 18 November 2026

### Prompt

A rolling update runs the old and the new API against the same database, and the migration Job runs before it. Write down a rule that keeps the old version working, and add a CI check that fails on a migration breaking it, test first.

### AI Response

Proposed expand then contract: within one release a migration's `up` only adds, and a drop or rename waits a release and names each object in a `contract:` comment. Drafted the decision with the options it beat, twelve tests, and a script that reads each migration's `up` (SQL and node-pg-migrate's builder calls) and fails on an unmarked drop or rename.

### What Your Team Did With It

- Wrote the decision before the code and pushed the tests against a stub first: CI's scripts job failed exactly the nine tests that need the check (run 44404221247), then passed with it.
- Checked the builder's method names in node-pg-migrate 9.0.0's own type definitions rather than from memory, and the `down` count in its CLI source, so the runbook gives the count explicitly.
- Kept the check to drops and renames, as the issue asks, and wrote down what a text check cannot see (type changes, a new `NOT NULL`). Dropping a constraint passes, so the planned partial-index migration for documents needs no marker.

## Deploy undo that matches what the run changed, 18 November 2026

### Prompt

The deploy workflow can leave an api and a worker from different commits, stops before watching a rollout when the apply fails, and on a re-run can undo one release too far. Fix those and skip markdown-only pushes, with tests that run the workflow's own steps and fail first.

### AI Response

Proposed recording each Deployment's revision before the apply and undoing only the ones whose revision moved, undoing all of those when any fails, reporting a failed apply and still watching, and a `!**/*.md` entry at the end of the paths filter. Drafted a test harness that runs the two step bodies from `deploy.yml` with stand-in commands, and the workflow change.

### What Your Team Did With It

- Wrote the decision before the code and pushed the tests against the old workflow first: 9 of the 14 failed locally, then all passed with the change.
- Checked the paths-filter rule on GitHub's workflow syntax page and the revision annotation on the cluster (read-only) instead of from memory.
- Found that on Windows the test's `bash` could resolve to a shell whose `kubectl` is the real one; the harness now refuses to run unless every command resolves to its stand-in, and puts the stand-ins first inside bash itself.
- Left out the HPA replicas item: removing the field scales the api to one replica on the next apply unless the live object is edited first (Kubernetes HPA page), which is the cluster owner's step.

## API that survives a PostgreSQL restart, 19 November 2026

### Prompt

The restart test on DOKS kept the data through a postgres pod deletion, but both API containers crashed, and the previous log ended with a printed pg client object. The pool in `db.ts` has no `error` listener. Fix it so the API logs the lost connection and stays up, with a test that fails first.

### AI Response

Proposed one `pool.on("error")` listener that writes a structured `error` line through `lib/log.ts` and does nothing else, since node-postgres has already removed the client and opens a new one on the next query, and a Jest test that emits `error` on the exported pool. Drafted the decision (D26), the test and the change.

### What Your Team Did With It

- Read the node-postgres Pool page for the `error` event instead of relying on memory, and checked the probes and `/health` in the repo before writing the decision.
- Pushed the test before the fix: it failed with "Unhandled error", the same path as the crash in the pod.
- An independent review found the log line dropped PostgreSQL's error code (57P01 on a server shutdown); a second test was added first and the code is now kept, the same way the Redis client does it.
- Left out pool timeouts and the container running `npm` as PID 1; both are follow-ups, after 24 November.

## A minimal browser client for the demo, 19 November 2026

### Prompt

The demo needs a page in a browser and none works yet. Build the smallest client on the merged `web/` skeleton, only against routes that are on main, with the rest shown disabled; serve it at `/` behind the existing Gateway and deploy it like the API. Tests first, and leave the open frontend pull requests alone.

### AI Response

Checked which routes are on main (auth and status only), then proposed one `request()` helper per the API contract, live sign-in and register pages, the documents and document view as disabled controls, a `web` Deployment, Service and HTTPRoute, and the web image in the deploy beside the api and worker. Drafted the decision row, the tests and the code.

### What Your Team Did With It

- Wrote the decision (ARCHITECTURE D27) before the code, and committed each set of tests before the code that makes it pass: 24 of 61 deploy and manifest tests failed before the Kubernetes change.
- Kept #93 and #91 open and untouched; the skeleton's own files changed by two lines in `main.jsx` and new scripts in `package.json`.
- Checked routing precedence in the Gateway API v1.6 reference, the nginx non-root note on Docker Hub, package visibility in GitHub Docs and package release dates on npm, instead of from memory.
- An independent review found that the first deploy would push a private image the cluster cannot pull, and that the sign-in page was also served over plain HTTP. The route now uses the HTTPS listener only, and the package is created and made public by hand before merging. With three Deployments, each rollout wait is 120 s so the deploy stays inside its ten-minute cluster login.

## Comments and live comments in the web client, 21 November 2026

### Prompt

Comments and mentions (#135) and the Socket.IO rooms (#136) are on main, but the browser client still shows the document view disabled. Wire the client to them: list, post, reply, resolve and delete comments, and show a comment that another browser posts without a reload. The documents routes (#116) are not on main, so open a version by its address. Write the decision first, tests before code, and read the server files for the contract.

### AI Response

Drafted the decision (ARCHITECTURE D28), a hash address parser, one function per comment route on the existing `request()` helper, a Socket.IO connection that joins the version room on every `connect`, one pure function that applies the three comment events to the list, and the comments panel with its tests.

### What Your Team Did With It

- Read the Socket.IO client documentation (the `connect` event also fires on reconnection, rooms are lost on disconnect) and the server's own files for the routes, the events and the join acknowledgement instead of relying on memory.
- An independent review found three errors that were fixed test first: Resolve was offered on threads the API refuses it on (only the thread's author may resolve), a slow or old list answer could overwrite a live comment or bring back a deleted one, and the token was read from storage on each render, so blocked storage sent requests without it. D28 was corrected where it claimed a role-based form and a document name in the mention notice.
- Left for later: roles are not known to the client, so viewers still see the form and get a refusal; Delete is shown on the user's own comments only; comment authors show as "Member" plus part of an id until the API returns a name.

## Share form and a cross-replica check, 21 November 2026

### Prompt

The demo needs a way to share a document with another user from the browser, using the shares routes that are on main, and the real-time claim needs proof that a comment crosses API pods. Build a minimal share form (tests first), and a script that holds two Socket.IO connections on different API pods through the Gateway and requires a posted comment to reach both.

### AI Response

Drafted the share form with the API's refusals in plain words and its tests, then a script split into a tested logic module (reading `/proc/net/tcp`, deciding which pod holds a socket, the run and its failure cases) and a thin entry that wires kubectl, fetch and `socket.io-client`.

### What Your Team Did With It

- Read the shares route and the role middleware to see what a non-owner and a non-member actually receive (403 and 404), and the socket server for the join answer and event names.
- Independent reviews found that a 401 showed the server's raw text on the form, that a socket reconnecting could move to another pod and give a PASS with no crossing, and that the pod attribution (a before and after connection count) could be fooled; these got tests first, a recount after the comment, and the counts written to the evidence.
- Left for later: link shares and role changes in the form, and running the script on the cluster, which needs a document with a version (#116).

## An operations panel: the design and its read-only backend, 21 November 2026

### Prompt

The demo has no terminal: the audience should see the app and then a live operations panel showing what `kubectl` would show (containers, autoscaler, node load, traffic, storage, events, logs) with an operator-only restart drill. Design it first, against the current Kubernetes, Prometheus and RBAC documentation and the cluster itself, then build the read-only backend, tests first.

### AI Response

Drafted decision D31 (a read-only `GET /api/v1/ops` behind sign-in and an admin check, an Eviction-based drill, Redis rate limit, an audit table, the page and its evidence file) and then the first of three pull requests: small functions that turn Kubernetes replies into cards, the Prometheus reads, the admin middleware, the route with a 5 s cache, and the RBAC manifests with render tests.

### What Your Team Did With It

- Checked every path, field and PromQL expression against the live cluster read-only (events carry their time only in a deprecated field on this cluster; metrics.k8s.io is served as v1beta1) instead of relying on the documentation alone.
- An independent review found a CPU quantity suffix the code could not read, a log line that would have shown an address, and a failed pod log read that dropped the whole card; each got a failing test first.
- Left for later: the drill, the page, setting the admin ids from the setup script, and measuring the panel's cost on the API pods.

## Gateway upload limit, nightly backup, demo seed and a patch to #116, 21 November 2026

### Prompt

Uploads through #116 would pass the Gateway, whose default body limit is 1 MiB; the database has no backup; the demo needs a document when uploads are not available; and #116 still carried a published Postgres port, an unused kustomization and a lockfile without integrity fields. Build, tests first: a ClientSettingsPolicy for 50 MiB, a pg_dump CronJob to Spaces with a rehearsed restore and a runbook, a seed script, and the three fixes on the #116 branch.

### AI Response

Drafted decisions D29 and D30 with their sources, then each change with its failing test first: a rendered-overlay test for the policy; 22 tests for the CronJob, the runbook and the restore script; a seed script checked on a migrated PostgreSQL. It ran the backup and the restore on the cluster and wrote the evidence file, and it merged main into the #116 branch and applied the three fixes there.

### What Your Team Did With It

- Checked every claim against the artifact: the CRD fields with `kubectl explain` on the cluster, the default body limit on nginx.org, the pg_dump and pg_restore flags, the CronJob fields and the Spaces lifecycle API on their own pages (D29, D30 list them with the date).
- The first seed script left the current version empty (a data-changing CTE cannot see rows another CTE of the same statement inserts); the check showed it and it was rewritten as one statement per step. The first CronJob run failed the repository's own SEC-2 check on who may read the Spaces keys; the check now names the backup job, and D30 says the backup shares the app's key until a key of its own exists.
- Left for later: a backup bucket and key of their own, a nightly restore check, the live-database restore (written from the documentation, not rehearsed), and the database-backed API tests on the #116 patch, which only CI ran.

## The operations page, the restart drill and its button, 21 November 2026

### Prompt

The demo has no terminal on screen: after an upload, show what kubectl would show, live, in the web client, and let an operator restart a pod on purpose so the audience watches Kubernetes replace it while the data stays. Build the page on the read-only route, then the drill (rate limited, audited, least privilege), then the button with a confirm dialog. Tests first, an independent review of each change.

### AI Response

Drafted the page (cards for containers, autoscaler, nodes, storage, traffic, events and requests, refreshing every 5 s), the drill route (Eviction API, Redis lock, audit table, its own RBAC file) and the button with its dialog and countdown, with their tests.

### What Your Team Did With It

- Checked each change with an independent reviewer before it was pushed; their findings were fixed with a failing test first: a blank page on a non-JSON answer, a stalled request ending the refresh, a drill response held by a hung database write, an unset host name failing open, focus and Tab handling in the dialog.
- Found that deleting a merged branch had closed the pull requests stacked on it, and rebuilt those by cherry-picking their own commits onto main.
- Left for later: per-pod CPU and memory charts, the image tag per service, a page layout check in a browser at lecture-room size, and measuring the panel's cost on the API pods.

## Closing #146 and #147 and the introduction review, 22 November 2026

### Prompt

Bring the two open pull requests of mine up to date with main, fix what is red, and check each against its diff before merging; read the project introduction pull request (#134) against the course's four points and what is on main.

### AI Response

Merged main into both branches, found the share-token test in `web/src/Root.test.jsx` left without its closing brace by an earlier merge (so the operations test ran inside it), closed it, and drafted the review comments.

### What Your Team Did With It

- Ran lint, format check, the web tests (225) and the build for #146, and the manifest renders, the shell syntax check and the 22 backup tests for #147, then waited for CI on the pushed heads (9 of 9 for both).
- Had each review comment checked against the repository by a second reader before it was posted; two word counts in the #134 comment were checked by hand.
- Left for later: the merges themselves, and Milton's change to the first sentence of the introduction.

## Grafana behind the Gateway, 22 November 2026

### Prompt

The demo path must show the Grafana dashboard without a terminal; the operations panel has the link but nothing sets it and Grafana has no public route. Add the smallest change, with the test written first.

### AI Response

Proposed a `/grafana` route on the HTTPS listener with a prefix rewrite, a `ReferenceGrant` for the cross-namespace Service, Grafana's `root_url`, and `GRAFANA_URL` on the doks overlay only; wrote the manifest test before the change.

### What Your Team Did With It

- Checked the Grafana and Gateway Fabric documentation for the sub-path and rewrite behaviour before using it, and kept anonymous access off.
- Ran the new test red (4 of 4) and then green with the manifest tests (61 of 61).
- Left for later: applying it to the cluster and the browser check of the link, which the presenter does.

## Board audit and a non-root web image, 22 November 2026

### Prompt

Audit every open issue and pull request against the record (column, boxes, owner, need for 2 and 5 December), close what is done or past its date with a dated comment, rank my issues that go beyond the demo by grade value, and start the top one on its own branch with the test written first. The Q&A check had just shown that the web image runs as root, which the sheet had claimed otherwise.

### AI Response

Read the 24 open issues and 6 open pull requests with their comments, wrote the audit table, proposed closing #22, #54, #67 and #80, ranked the issues (#70 and #104 first but both need a cluster action), and for #96 proposed moving the web image to `nginx/nginx-unprivileged` with the tests first.

### What Your Team Did With It

- Closed the four issues with one dated sentence each; kept #70 and #104 for a decision because each needs a write on the cluster.
- Checked the unprivileged image's user, port and the old repository's deprecation notice against its Dockerfile and Docker Hub page before using them (D27).
- Ran the new tests red (4 failures, 1 error), then green with the other k8s tests; an independent reviewer found a wrong sentence about the Gateway route and a test that passed without the change, both fixed.
- Left for later: building and running the image (CI builds it but does not start it), and the merge, which is Milton's review and Nabeegh's call (PR #164).

## The documents page lists and uploads, 22 November 2026

### Prompt

The live site still shows "Your documents appear here after 24 Nov" although the documents routes are deployed. Replace the placeholder on the Documents page with the real list and a working upload, on my own branch, with the tests changed first, because the demo needs it and PR #93 is still waiting on changes.

### AI Response

Wrote the failing tests for the list, Load more, the empty and error states and upload, then the page and a small `documents.js` client; after an independent read of the diff it added tests and fixes for a document with no current version, a double click on Load more, a failed reload after an upload, the API's own validation message and the real list of allowed file types.

### What Your Team Did With It

- Checked the response shape, the cursor, the multipart fields, the 50 MiB limit and the allowed extensions against `api/src/routes/documents.ts` and `parseUpload.ts` before relying on them.
- Ran the tests red, then green (225 web tests, lint, format check, build); the five edge-case tests were red before their fix.
- Left for later: a browser check on the cluster after the deploy, search and tags on this page, and a version number in the list (the API does not return one).

## Share from the documents list, 22 November 2026

### Prompt

The share form needs a document id, and the new list does not show ids. Make Share on each document I own fill the form, with the tests first.

### AI Response

Added a Share button on owned rows and a `documentId` prop on the form; after an independent read it fixed two gaps (choosing the same document again did nothing, and an old success message stayed), each with a test that failed first.

### What Your Team Did With It

- Ran the four web checks (244 tests, lint, format check, build) before pushing to PR #146.
- Left for later: a browser check, and unique button names for documents with the same title.

## Follow-ups to the rollout check, 22 November 2026

### Prompt

Do the four small follow-ups on my own issue #113 (a comment, two exit-code assertions, a clearer message for a huge maxSurge), tests first, in CI rather than on this laptop where the script tests are slow.

### AI Response

Wrote the tests and pushed them alone so CI showed the out-of-range case failing, then changed the script; an independent read found no error.

### What Your Team Did With It

- Corrected two mistakes of the first test commit (a broken newline escape and a message pattern that did not match the script's wording) before the fix went in.
- Left for later: item 5 of #113 and the merge of PR #166.

## Redrawing the architecture figure from main, 23 November 2026

### Prompt

The architecture picture still shows Datadog, Toronto and two nodes. Redraw it from what is on main (the manifests in k8s/ and the workflows), plus a simpler one-slide version of at most ten boxes, readable when projected, and keep the SVG editable.

### AI Response

Read the manifests, workflows and code behind each box, wrote both figures as plain SVG, measured every label and arrow in a headless browser (text inside its box, no overlaps, no arrow through a box) and rendered 1920 px PNGs; an independent read of the result found no wrong box or number, and three drawing problems (dashed and solid arrows used inconsistently, one arrow pointing the wrong way, a label that read as Postgres writing to Spaces) plus three over-strong sentences in the log entry, all fixed.

### What Your Team Did With It

- Kept only what the manifests prove, and listed in BUILD_LOG what is left off on purpose (node count, Spaces region, alert policies, the Kubernetes API read by the operations page).
- Checked the region, schedule, replica counts and routes against the files, not against the old figure.
- Left for later: the Mermaid diagram at the top of docs/ARCHITECTURE.md still says Toronto and two nodes.

## A kubectl context check for the local scripts, and a queue card on the operations panel, 23 November 2026

### Prompt

Do #106 (every script that changes the cluster refuses to run unless kubectl's current context is the one named, a test per script), then #30 (the worker's queue length on the operations panel, from the existing ops snapshot), each on its own branch with the tests first.

### AI Response

Wrote the design (D32) first, then the failing tests with a stand-in kubectl on another context, then the shared check and the call sites; for #30, three API tests and two web tests that failed, then the snapshot field and a card. An independent read of #106 found a garbled error message (the context name printed twice), which the tests had missed because they matched only the name; it was fixed after a test of the exact text.

### What Your Team Did With It

- Checked DigitalOcean's `kubeconfig save` reference for the context it selects (the reason the check goes after the save) and the kubectl reference for `config current-context`.
- Saw the first test run fail (11 of 14, the writers ran helm and applied) before the wiring went in; the tests that start Node scripts cannot run on this Windows laptop, so CI on Linux is their first run (PR #170: green).
- Left for later: `cluster-down.sh` and `alerts.sh` have no check; the queue card shows 0 until something enqueues jobs.

## Comparing two versions of a text document, 23 November 2026

### Prompt

Build #23: write the design line first (what is compared, where the diff is computed, who may see it), then the API route that returns the line diff of two versions with the same 403/404 rules as the version routes, then a "Compare versions" view on the document page; tests first, on my own branch.

### AI Response

Wrote D33, then failing tests for the rules and the view, then the route, a copy of the worker's line diff for the API and the component; an independent read of the diff then checked access, route order and the limits.

### What Your Team Did With It

- Chose to compute the diff in the API and not through the worker queue, because nothing enqueues jobs yet and no result is stored; the choice and the option it beat are in D33.
- Ran the rules and view tests red, then green; the six route tests need a database that this laptop does not have, so CI runs them first.
- Left for later: PDF and image comparison, and a browser check.

## The deploy gate's live rollback and the cluster-up region default, 23 November 2026

### Prompt

Prove the deploy gate's rollback on the live site with one deliberately broken web config that CI cannot see, record the run, revert it, then fix the region default in cluster-up.sh to the cluster's real region with a test that fails first, and bring the diagram and evidence docs in line.

### AI Response

Prepared the broken-config and revert branches, recorded the web pods and `/health` every 10 seconds through the failed run, wrote the evidence file from the run log, and made the region change test first with a stand-in `doctl`; a separate read of the docs then found a worker edge in the diagram that the code does not support and a stale comment.

### What Your Team Did With It

- Merged the two pull requests themselves, one after the other, and kept the site's recording off the rollout window; the gate undid web, api and worker and `/health` answered 200 at every sample.
- Corrected the diagram (no worker edges to PostgreSQL or Spaces, no sticky sessions) after the independent read, and kept the claim that only a rollout failure was shown, not a smoke-check failure.
- Left for later: the smoke-check rollback on the cluster (plan on #70), and the other `cluster-up.sh` defaults that the closed #94 carried.

## Rehearsing the 75-second demo on the live site and a preflight script (#174), 23 November 2026

### Prompt

Rehearse every step of the 75-second demo path against the live cluster through the API (sign in as two users, upload, share by role, a comment from one user received by the other over the real-time channel, a database pod restart, the deploy evidence), write a script that checks the cluster, the site and the demo data before the slot and seeds what is missing, and open an issue and a pull request for anything that fails.

### AI Response

Wrote a private rehearsal script and ran it three times, found that one demo document had never been created, wrote the design note (D34), the tests with stand-ins for `kubectl` and `curl` (red first), and the preflight script, then had a separate reviewer read the diff before the pull request; it also assembled the evidence file from the raw runs.

### What Your Team Did With It

- Decided that seeding goes through the API and not the database, so one upload also proves the Spaces bucket, and that passwords stay in the environment.
- Ran the preflight against the live cluster themselves (it created the missing draft; the second run changed nothing) and kept the evidence file as raw output, including the run that failed because of a wrong path in the check.
- Left for later: the clicks in a browser, the admin's pre-slot comment, and the merge of the pull request.


## Demo polish for the 24 November presentation (D36, #176)

### Prompt

Fix nine faults found in a browser run of the demo path (selects, Operations layout, chart labels, headline sizes, empty log card, comment author names, document title, share confirmation, two Grafana panels), tests first, merge and deploy the same evening.

### AI Response

Read the code and the live Prometheus data, found that both Grafana faults were not query errors (an all-zero panel under `percentunit`; a hidden line), wrote the failing tests, then the changes, ran a blind verifier, merged after CI and checked the deployed bundle and API.

### What Your Team Did With It

- Chose a fixed 0 to 100% axis for the 5xx panel as the brief asked, and kept `softMax` as the fallback.
- Applied the Grafana dashboard to the cluster by hand because the deploy workflow does not cover it, and removed the rehearsal share through the API.
- Left for later: a click-through of the live Operations page, and an end-to-end test of the Grafana panels in a browser.

## Grafana dashboard inside the Operations page (D37, #178)

### Prompt

Show the ContentCollab Grafana dashboard inside the Operations page so the demo never leaves the app: allow embedding in Grafana, keep the login, add an iframe with a title and fixed height, keep the link as a fallback, tests first.

### AI Response

Checked the live response headers and Grafana's documentation, found that the dashboard uid in the repo differs from the address first suggested, wrote the design (D37) and the failing tests, then the component and the one manifest line, ran a blind review, and checked the applied cluster change and the deployed bundle.

### What Your Team Did With It

- Chose to keep the login as the gate rather than allow anonymous viewing, and accepted that `allow_embedding` is a global switch (noted in D37 as a limit).
- Applied the Grafana change by hand because the deploy workflow does not cover `k8s/observability`.
- Left for later: a click-through of the frame in the live page, and a `frame-ancestors` policy.

## Live check of the demo path and the demo freeze of 28 November 2026

### Prompt

Find out what production runs and whether it equals main; check the demo path on the live site with scripts (sign in, upload, download, share as commenter, a live comment in a second session, the Operations page with the embedded Grafana panel, restart of the database pod from the action bar, pod age, file and comment survive), time each step, and if everything passes tag the verified commit, move the demo pin to it and cut the 75-second script to the measured path.

### AI Response

Read the images on the cluster and the diff to main, wrote an API and Socket.IO script and a Playwright run against the live site, ran them twice, looked at the screenshots to confirm the Grafana panels held data, timed the Grafana frame separately, then wrote the evidence file, the tag, the pin change and the script update. The first draft of the script table had two claims the evidence did not support (a pod age that the practice restart would change, and a "zero failed requests" line); both were removed before the file was committed.

### What Your Team Did With It

- Kept the check on the live site as the evidence for the freeze, and left the browser clicks for the upload, download and Share form to the first rehearsal on the presenting laptop.
- Kept the 24 November tag and branch, and added the tag `demo-2026-11-28` at the commit production already runs.

## 28 November 2026: finishing the document viewer (#49) and merging the realtime hook (#167)

### Prompt

Finish the PDF and image rendering of the draft PR #91 on its branch with the Bearer token, fix the format and lint failures, write the tests first, run one independent review, and merge when CI is green; then check what changed in #167 after the approval and merge it if clean.

### AI Response

Read the web client's request and download helpers, wrote the viewer tests and watched them fail, added the viewer component and wired it into the document page, removed the three stub files, fixed formatting and lint, had the change reviewed by a separate reader without the author's notes, added the tests the review asked for (a late answer after a version change or unmount) and checked that removing the guard fails them, merged main into the branch, and merged after CI passed. For #167 it compared the commits after the approval and found only the merge of main and a small hook cleanup.

### What Your Team Did With It

- Kept the in-page preview limited to PDF and images, and left comment pins and the share dialog (#146) out, as D28 already says.
- Left the download abort and the server-side `version:created` emit as known limits in BUILD_LOG.

## 28 November 2026: a PostgreSQL card for the Operations page (#191) and graceful answers when a dependency is down (#185)

### Prompt

Build the PostgreSQL connections and transactions card for the Operations page, checking what is already scraped first; then make the app answer clearly when PostgreSQL, Redis, Spaces or the worker is down, each with a test, and write a failure-mode table. Design row first, tests first, one independent review.

### AI Response

Found that Prometheus scrapes no database series, proposed reading the statistics views directly in a read-only transaction under PostgreSQL's built-in statistics role, wrote the tests and the card, and after the review fixed a doc wording and a timing-based test. For the failure modes, read the code paths, found that a database or storage outage looked to the user like a bug ("Internal Server Error"), and proposed a 503 answer with a plain message, recognised from the error's shape, in a new middleware rather than in the shared error handler.

### What Your Team Did With It

- Kept the card to "now" numbers and left history to a future exporter, as D41 says.
- Dropped the claim "Nothing was changed" from the database message, because a commit can land just before the connection breaks.
- Kept live outage drills for after the demo, and marked each row of `docs/engineering/FAILURE_MODES.md` as drilled or read from code.


## 1 December 2026: a second PostgreSQL copy that takes over on failure (#201)

### Prompt

Measure the cluster's free memory without changing anything, compare an operator, a packaged high-availability chart and a hand-built replica, and record the decision first. Build the chosen option with one copy on each node and the API on the Service that follows the primary. Then, a later change of plan: run the failover test today in a GitHub Actions job on a throwaway cluster, and stop at an open pull request with CI green, not merged.

### AI Response

Measured the headroom with read-only commands and checked each option against its current documentation. Proposed CloudNativePG, because a maintained operator gives automatic promotion for about 100 MB more than a hand-built replica. Wrote the tests first, then the manifests, and then a kind job that rehearses the whole cut-over and deletes the primary. An independent review found that the test document lacked its owner's share row, and that the test could pass while the app still used the old database; both were fixed. The first passing run showed a 183 s pause, traced to the default 180 s smart shutdown, and the change set it to 0, which brought the measured time to 2.7 s.

### What Your Team Did With It

- Kept the old StatefulSet running until the same test passes on DOKS, and planned the cut-over for after the talk.
- Accepted fast shutdown, which rolls back open transactions, as the price of a 3 s failover instead of 3 minutes.
- Left the Operations page change (Restart button and storage cards on the new pods) to a follow-up issue.

## 5 December 2026: Enter to send, editing your own comment and an Approve button (D51)

### Prompt

In the comment box, Enter should post and Shift+Enter add a new line, without posting during an input method composition or for a blank box. Let authors edit and delete their own comments, ask before deleting, and add an Approve button for those who may comment. Check what the comment API already allows before changing it, and test that edits and deletes reach other open tabs.

### AI Response

Read the comment route: an edit of the text was already limited to its author, and edits and deletes were already sent to other tabs. Showed that `updatedAt` cannot mark an edit, because resolving a thread also sets it, and proposed one nullable `edited_at` column. Wrote the tests first, then the key handling, the edit box, the confirm step and the Approve button, reading the role from the document the page already loads.

### What Your Team Did With It

- Checked the composition rule against MDN's keydown page (isComposing, and keyCode 229).
- Showed the tests failing before the code; for the tests of what must not happen, removed each guard in turn to see its test fail.
- Accepted last writer wins for edits, and left whitespace-only bodies refused by the page but not by the API (both in D51).

## Expiring share links on the web (#41), 5 December 2026

### Prompt

Owners need to create, copy and revoke expiring share links in the web app, and anyone opening one should land on the document after signing in. The API stores link shares but each route checks the caller's own share. My approach: redeem the link into the caller's own share and cascade revokes. Check the SQL and the token handling, and write the tests before the code.

### AI Response

Redeem with one statement: select the live link, insert a share for the caller with the link's role and expiry, and on a conflict update only a share that has already expired, so a live share is never changed. Record the link on the redeemed share with a foreign key that cascades on delete, so revoking the link removes it. Keep the token in the URL fragment and the request body only. It proposed Jest tests for grant, expiry, revoke and kept shares, and Vitest tests for the owner card and the link page.

### What Your Team Did With It

- Checked against the sources: PostgreSQL 18 INSERT and constraint pages, RFC 3986 and MDN, cited in the 5 December entry of `docs/BUILD_LOG.md` and in D46 of `docs/ARCHITECTURE.md`.
- Tested: the tests were pushed first and failed in CI (run 47536344641), then passed with the code. An independent review found three 404 tests that passed without the route; they now check the message. It also led to paging the link list and blocking owner grants.
- Left open in the pull request (PR #220): a later change of a link's role or expiry does not reach shares already opened, and sockets check access only when they join.

## Prometheus alert rules (D48), 5 December 2026

### Prompt

The architecture lists alerts on 5xx rate, latency, pod restarts, queue depth and disk, but Prometheus loads no rules. Write the rules with tests that fire and stay quiet, show firing alerts on the Operations page if it is a small change, and make the failure-handling rows of the architecture true of the code, without building idempotency keys or optimistic locking.

### AI Response

Four rules in one file loaded by `rule_files` (5xx ratio, p95 latency, container restarts, database disk), each with a firing and a quiet `promtool` case; kube-state-metrics also watches pods; the Alerts card counts `ALERTS{alertstate="firing"}`. No queue rule, because no queue metric reaches Prometheus. The architecture rows rewritten to say what is built, and idempotency keys and optimistic locking stated as not built.

### What Your Team Did With It

- Checked against the sources: the Prometheus rule unit-testing page and the kube-state-metrics v2.20.0 pod metrics, cited in the 5 December entry of `docs/BUILD_LOG.md`.
- Tested: the rule tests failed on the empty file and passed with the rules. An independent review found a wrong claim (the worker's `send-email` already passes an idempotency key to Resend) and untested boundaries; a new boundary test showed `increase()` firing on exactly 3 restarts, so the restart rule was changed to the highest minus the lowest count.
- Left open in the pull request (PR #222): the rules send no email (no Alertmanager), and the disk rule needs the kubelet scrape job of #219 to run.

## Header, Operations link and role names (D50), 5 December 2026

### Prompt

Before the demo video: make the brand link home and space the header links; show the Operations link only to operators, using what the API already knows; capitalise the role names and say in one line what each allows, read from the code; make the type sizes and spacing consistent across the Documents, document and comments pages.

### AI Response

A small `GET /api/v1/ops/access` route behind the existing operator check, so the web client can hide the link without building the operations snapshot. A role-label module used by the Share form, the link card and the Documents list, a meaning line under the role select, and `docs/ROLES.md`. One body size, one small size and a stepped heading scale in `app.css`.

### What Your Team Did With It

- Checked against the code: each role statement was traced to a `requireRole(...)` list or to the comment routes (editing is author-only; deleting is author or owner).
- Tested: tests were written first and failed before the code (Jest for the route; Vitest for the header, roles and styles). An independent review found no error and four should-fix items, which were fixed test-first.
- Decided: the 24 Nov presentation sizes for h2, h3 and the comment body were replaced by the new scale, and their test was changed with them. Comment keys, editing and Approve were left to their own change (D51).

## Consistent layout and cloud cards on Operations (D52), 5 December 2026

### Prompt

The interface looks unfinished. No dark mode and no new features: this is a cloud project, so make the cloud components very clear. Give every page one consistent look, and give each Operations card its cloud component's name, a plain sentence and a status badge. Do not change the API. Then fix the findings of a live walkthrough.

### AI Response

A CSS-only layout (one card width, three button styles, aligned rows and numbers). A small client module derives each card's badge from the snapshot the page already loads. Card titles name the Kubernetes, PostgreSQL, DigitalOcean, Prometheus and Redis parts. The Alerts table builds its disk rows from the measured volume figure.

### What Your Team Did With It

- Checked against the code: each card description was traced to the code or a decision row. The review corrected the queue sentence to share and mention emails.
- Tested: tests were written first and failed before the code. Screenshots of every page were taken before and after. An independent review and a delta check were run.
- Decided: the badges are display only; alerting stays with D35 and D48. The `.txt` preview was left as designed (#49).

