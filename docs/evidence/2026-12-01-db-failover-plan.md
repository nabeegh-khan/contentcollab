# Database failover plan on DOKS (#201, ARCHITECTURE D43)

Written 1 December 2026. Nothing here runs before the end of the talk on Wed 2 Dec 3:00pm (presentation freeze #187). The same sequence already runs in CI on a kind cluster (`.github/workflows/db-failover.yml`, timings in `docs/evidence/2026-12-01-db-failover-ci.txt`); this is the DOKS run, planned for Thu 3 Dec 3:45pm.

Commands are Windows PowerShell 5.1, one per line, from the repository root, with the context `do-nyc3-contentcollab`. Check `$LASTEXITCODE` after each; stop at the first non-zero.

## 0. Before (Wed 2 Dec, after the talk)

1. Production back on main (the demo pin is lifted) and `#205` CI green on its head, rebased on main.
2. Take a fresh dump first, so the nightly backup is not the only copy:
   `kubectl -n contentcollab create job --from=cronjob/db-backup db-backup-before-ha`
   `kubectl -n contentcollab wait job/db-backup-before-ha --for=condition=complete --timeout=900s`
3. Check the database login is the name the Cluster's `owner` expects (`user`): prints only the name.
   `kubectl -n contentcollab get secret app-secrets -o jsonpath='{.data.DB_USER}' | ForEach-Object { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($_)) }`
   If it is not `user`, stop: change `owner` and `externalClusters[0].connectionParameters.user` in `k8s/base/postgres-ha.yaml` first.

## 1. Cut-over (a short write pause, announced to the team)

1. Stop writes, so the import sees the final data:
   `kubectl -n contentcollab scale deployment/api deployment/worker --replicas=0`
2. Operator (cluster-wide, once):
   `kubectl apply --server-side -k k8s/cnpg`
   `kubectl -n cnpg-system rollout status deployment/cnpg-controller-manager --timeout=300s`
3. The Cluster's login, same name and password as `app-secrets`, applied over stdin (nothing written to disk):
   Run these lines:
   `$u = kubectl -n contentcollab get secret app-secrets -o jsonpath='{.data.DB_USER}'`
   `$p = kubectl -n contentcollab get secret app-secrets -o jsonpath='{.data.DB_PASSWORD}'`
   `"apiVersion: v1`nkind: Secret`nmetadata: {name: pg-app, namespace: contentcollab}`ntype: kubernetes.io/basic-auth`ndata: {username: $u, password: $p}" | kubectl apply --server-side -f -`
   `Remove-Variable u, p`
4. The Cluster only (the rest of the overlay comes with the merge):
   `kubectl kustomize k8s/doks | Out-File -Encoding utf8 $env:TEMP\doks.yaml`
   Apply the `Cluster` document from that file (the one with `kind: Cluster`), for example with the PR's own render step in Git Bash:
   `& "C:\Program Files\Git\bin\bash.exe" -c "kubectl kustomize k8s/doks | yq 'select(.kind == \"Cluster\")' | kubectl apply -f -"`
5. Wait for both instances and the import:
   `kubectl -n contentcollab wait cluster/pg --for=condition=Ready --timeout=900s`
   `kubectl -n contentcollab get pods -l cnpg.io/cluster=pg -o wide` (two pods, two different nodes)
6. Count rows on both sides; the numbers must match:
   `kubectl -n contentcollab exec postgres-0 -- psql -U user -d contentcollab -tAc "SELECT (SELECT count(*) FROM documents), (SELECT count(*) FROM comments), (SELECT count(*) FROM users)"`
   `kubectl -n contentcollab exec pg-1 -c postgres -- psql -U postgres -d contentcollab -tAc "SELECT (SELECT count(*) FROM documents), (SELECT count(*) FROM comments), (SELECT count(*) FROM users)"`
   (`pg-1` is the first instance; `kubectl -n contentcollab get cluster pg -o jsonpath='{.status.currentPrimary}'` names the primary.)
7. Merge #205 (squash). The deploy applies `DB_HOST: pg-rw` with the new images and scales the API and worker back.
   `gh run watch` on the deploy run; then `Invoke-WebRequest https://contentcollab.app/health -UseBasicParsing` answers 200 with postgres ok.

Rollback at any point before step 7: delete the Cluster (`kubectl -n contentcollab delete cluster pg`) and scale the API and worker back to 2 and 1; the StatefulSet was never changed. After step 7: revert the merge commit on main; the deploy puts `DB_HOST` back to `postgres`. Writes made on `pg` after the merge would then be lost, so decide within minutes.

## 2. Failover test (Thu 3 Dec 3:45pm)

1. Write a marker comment through the app (sign in, open a document, comment "failover marker <time>").
2. Note the primary and start a clock:
   `$old = kubectl -n contentcollab get cluster pg -o jsonpath='{.status.currentPrimary}'`
   `$t0 = Get-Date`
   `kubectl -n contentcollab delete pod $old --wait=false`
3. Poll until the app answers and the primary has moved:
   `do { Start-Sleep -Milliseconds 500; $s = try { (Invoke-WebRequest https://contentcollab.app/health -UseBasicParsing -TimeoutSec 3).StatusCode } catch { 0 }; $new = kubectl -n contentcollab get cluster pg -o jsonpath='{.status.currentPrimary}' } until ($s -eq 200 -and $new -ne $old)`
   `((Get-Date) - $t0).TotalSeconds`
4. Reload the document: the marker comment is there; post a second comment (writes work on the new primary).
5. `kubectl -n contentcollab get pods -l cnpg.io/cluster=pg -o wide`: the old pod is back as a replica, the two on different nodes.
6. Record times and outputs in `docs/evidence/2026-12-03-db-failover-doks.txt`, next to the CI numbers.

## 3. If automatic promotion does not happen (fallback, decided in #201)

Promote by hand and say so in the report's limitations. With the operator's plugin (`kubectl cnpg`, matching 1.30.2) the command is
`kubectl cnpg promote pg <replica-pod> -n contentcollab`.
Check the syntax against the plugin page of the 1.30 docs (https://cloudnative-pg.io/docs/1.30/kubectl-plugin/) before running it; install the plugin from the 1.30.2 release rather than editing the Cluster status by hand.

## 4. After the test passes

Follow-up issue: remove the StatefulSet `postgres` (its volume is Retain), label the instances `app: postgres`, and change the Operations page (`api/src/lib/ops/drill.ts`, `live.ts`, `disk.ts`) to find the primary by `cnpg.io/instanceRole=primary`, so the Restart button and the storage cards follow the new pods. Until then the Restart button must not be used.
