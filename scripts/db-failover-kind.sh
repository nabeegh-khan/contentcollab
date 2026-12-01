#!/usr/bin/env bash
# The failover test of ARCHITECTURE D43 (#201), on a throwaway kind cluster in CI, never on
# the DOKS cluster. It rehearses the cut-over the way docs/evidence/2026-12-01-db-failover-plan.md
# runs it on DOKS, then kills the primary:
#   1. the app on the old StatefulSet `postgres`; comment A written through the API
#   2. the CloudNativePG Cluster `pg` imports the database from it; both instances ready
#   3. the overlay as committed (DB_HOST pg-rw); the old StatefulSet scaled to 0, so nothing
#      can still be served from it; comment A must be there; comment B written
#   4. the primary pod is deleted; time until the API reads and writes again; A, B, C survive
# Expects: a kind cluster with two worker nodes as the current context, the operator
# installed (k8s/cnpg), and the image contentcollab-api:dev loaded into kind.
# Writes the timings to $OUT (default /tmp/db-failover.txt). Exit 1 on any failed check.
set -euo pipefail

NS=contentcollab
OUT=${OUT:-/tmp/db-failover.txt}
PORT=18080
API="http://127.0.0.1:$PORT"
DB_USER=user # the name the StatefulSet's probes and the Cluster's owner use (D43)
DB_PASSWORD=ci-only-password
EMAIL=failover@example.com
PASS=failover-pass-1
FAILOVER_LIMIT_MS=300000
PF_PID=

log() { echo "$(date -u +%H:%M:%S.%3N) $*" | tee -a "$OUT"; }
fail() { log "FAIL $*"; [ -f /tmp/pf.log ] && sed 's/^/port-forward: /' /tmp/pf.log | tail -5; exit 1; }
now_ms() { date +%s%3N; }

stop_forward() {
  if [ -n "$PF_PID" ]; then kill "$PF_PID" 2>/dev/null || true; wait "$PF_PID" 2>/dev/null || true; fi
  PF_PID=
}
trap stop_forward EXIT

# A port-forward to the Service binds one API pod; restarted after each API rollout
forward() {
  stop_forward
  kubectl -n "$NS" port-forward svc/api "$PORT:3000" >/tmp/pf.log 2>&1 &
  PF_PID=$!
  for _ in $(seq 1 60); do curl -s --max-time 3 -o /dev/null "$API/health" && return 0; sleep 1; done
  fail "port-forward to the API did not answer"
}

# The minikube overlay as rendered. "before" drops the Cluster and points DB_HOST at the old
# StatefulSet (the state of production today); "cluster" is the Cluster alone; "after" is the
# overlay as committed. The Cluster's anti-affinity is "required" in both, as on DOKS (the
# minikube overlay only prefers it, having one node); "after" must not change the live Cluster,
# or the operator could roll the instances just before the primary is deleted
REQUIRED='(select(.kind == "Cluster") | .spec.affinity.podAntiAffinityType) = "required"'
render() {
  case $1 in
    before) kubectl kustomize k8s/minikube |
      yq 'select(.kind != "Cluster") | (select(.kind == "ConfigMap" and .metadata.name == "app-config") | .data.DB_HOST) = "postgres"' ;;
    cluster) kubectl kustomize k8s/minikube | yq "select(.kind == \"Cluster\") | $REQUIRED" ;;
    after) kubectl kustomize k8s/minikube | yq "$REQUIRED" ;;
  esac
}

psql_old() { kubectl -n "$NS" exec postgres-0 -- psql -U "$DB_USER" -d contentcollab -tAq -c "$1"; }
psql_pg() { kubectl -n "$NS" exec "$1" -c postgres -- psql -d contentcollab -tAq -c "$2"; }

token() {
  local t
  t=$(curl -s --max-time 5 -X POST "$API/api/v1/auth/login" -H 'content-type: application/json' \
    -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" | jq -r '.token // empty') || true
  [ -n "$t" ] || fail "login"
  TOKEN=$t
}

comments_url() { echo "$API/api/v1/documents/$DOC/versions/$VER/comments"; }

# Prints the HTTP status (000 when no answer)
post_comment() {
  curl -s --max-time 5 -o /dev/null -w '%{http_code}' -X POST "$(comments_url)" \
    -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d "{\"body\":\"$1\"}" || true
}

# 0 when every given marker is in the comment list
has_comments() {
  local body
  body=$(curl -sf --max-time 3 "$(comments_url)" -H "authorization: Bearer $TOKEN") || return 1
  for m in "$@"; do grep -q "$m" <<<"$body" || return 1; done
}

primary() { kubectl -n "$NS" get cluster pg -o jsonpath='{.status.currentPrimary}'; }

: >"$OUT"
log "kind failover test for D43 (#201), commit ${GITHUB_SHA:-local}"
kubectl get nodes -o wide | tee -a "$OUT"

# --- 1. The app on the old StatefulSet ----------------------------------------------------
kubectl create namespace "$NS" --dry-run=client -o yaml | kubectl apply -f -
kubectl -n "$NS" create secret generic app-secrets \
  --from-literal=DB_USER="$DB_USER" --from-literal=DB_PASSWORD="$DB_PASSWORD" \
  --from-literal=JWT_SECRET=ci-only-jwt --from-literal=SPACES_KEY=none --from-literal=SPACES_SECRET=none \
  --dry-run=client -o yaml | kubectl apply -f -
render before | kubectl apply -f -
kubectl -n "$NS" rollout status statefulset/postgres --timeout=300s
kubectl -n "$NS" rollout status deployment/redis --timeout=300s
kubectl -n "$NS" wait pod -l app=api --for=jsonpath='{.status.phase}'=Running --timeout=300s
# Schema, as the migrate Job does on DOKS (k8s/doks/migrate-job.yaml)
kubectl -n "$NS" exec deploy/api -- sh -c \
  'PGHOST=$DB_HOST PGPORT=$DB_PORT PGDATABASE=$DB_NAME PGUSER=$DB_USER PGPASSWORD=$DB_PASSWORD npm run migrate -- up' >/tmp/migrate.log 2>&1 ||
  { cat /tmp/migrate.log; fail "migrations"; }
kubectl -n "$NS" rollout status deployment/api --timeout=300s
forward
curl -sf --max-time 10 -X POST "$API/api/v1/auth/register" -H 'content-type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\",\"displayName\":\"Failover\"}" >/dev/null || fail "register"
token
# A document, its version and the owner's share without Spaces: the rows an upload leaves
# (documents.ts), since the comment routes look the caller up in shares (requireRole.ts)
OWNER=$(psql_old "SELECT id FROM users WHERE email = '$EMAIL'")
DOC=$(psql_old "INSERT INTO documents (title, owner_id) VALUES ('failover', '$OWNER') RETURNING id")
VER=$(psql_old "INSERT INTO document_versions (document_id, number, filename, content_type, size, checksum, object_key, uploaded_by) VALUES ('$DOC', 1, 'f.txt', 'text/plain', 1, 'x', 'documents/x', '$OWNER') RETURNING id")
psql_old "UPDATE documents SET current_version_id = '$VER' WHERE id = '$DOC'" >/dev/null
psql_old "INSERT INTO shares (document_id, user_id, role) VALUES ('$DOC', '$OWNER', 'owner')" >/dev/null
code=$(post_comment comment-A-before-import)
[ "$code" = 201 ] || fail "comment A (HTTP $code)"
log "PASS comment A written on the old StatefulSet"

# --- 2. Import into the CloudNativePG cluster ---------------------------------------------
kubectl -n "$NS" create secret generic pg-app --type=kubernetes.io/basic-auth \
  --from-literal=username="$DB_USER" --from-literal=password="$DB_PASSWORD" \
  --dry-run=client -o yaml | kubectl apply -f -
t=$(now_ms)
# The operator's webhook can lag its Deployment by a few seconds
for i in 1 2 3 4 5 6; do render cluster | kubectl apply -f - && break; [ "$i" = 6 ] && fail "apply Cluster"; sleep 10; done
kubectl -n "$NS" wait cluster/pg --for=condition=Ready --timeout=900s ||
  { kubectl -n "$NS" get cluster pg -o yaml | tail -40; kubectl -n "$NS" get pods -o wide; fail "cluster pg not ready"; }
# Ready needs the primary only; the failover needs the replica streaming too
kubectl -n "$NS" wait cluster/pg --for=jsonpath='{.status.readyInstances}'=2 --timeout=600s || fail "replica not ready"
log "PASS cluster pg: 2 ready instances, import included, $(( ($(now_ms) - t) / 1000 )) s after the apply"
kubectl -n "$NS" get pods -l cnpg.io/podRole=instance -o wide | tee -a "$OUT"
nodes=$(kubectl -n "$NS" get pods -l cnpg.io/podRole=instance -o jsonpath='{range .items[*]}{.spec.nodeName}{"\n"}{end}' | grep -v '^$' | sort -u | wc -l)
[ "$nodes" = 2 ] || fail "the two instances are not on two nodes ($nodes)"
log "PASS the two instances run on two different nodes"

# --- 3. The overlay as committed: the app on pg-rw, the old copy stopped -------------------
render after | kubectl apply -f -
kubectl -n "$NS" rollout restart deployment/api
kubectl -n "$NS" rollout status deployment/api --timeout=300s
host=$(kubectl -n "$NS" exec deploy/api -- printenv DB_HOST)
[ "$host" = pg-rw ] || fail "the API's DB_HOST is '$host', not pg-rw"
# The StatefulSet was only the import source: stopping it proves every answer below comes from pg
kubectl -n "$NS" scale statefulset/postgres --replicas=0
kubectl -n "$NS" wait pod/postgres-0 --for=delete --timeout=120s
forward
token
has_comments comment-A-before-import || fail "comment A missing after the import"
log "PASS comment A read back through pg-rw, old StatefulSet stopped (import kept the data)"
code=$(post_comment comment-B-before-failover)
[ "$code" = 201 ] || fail "comment B (HTTP $code)"
log "PASS comment B written through pg-rw"

# --- 4. Delete the primary ----------------------------------------------------------------
old=$(primary)
replica=$(kubectl -n "$NS" get pods -l cnpg.io/podRole=instance -o jsonpath='{.items[*].metadata.name}' | tr ' ' '\n' | grep -vx "$old" || true)
[ -n "$replica" ] || fail "no replica besides the primary $old"
# B was written on the primary: wait until the replica has it, so the test measures failover, not lag
synced=
for _ in $(seq 1 60); do
  if [ "$(psql_pg "$replica" "SELECT count(*) FROM comments WHERE body = 'comment-B-before-failover'" || true)" = 1 ]; then synced=1; break; fi
  sleep 1
done
[ -n "$synced" ] || fail "replica $replica did not receive comment B within 60 s"
log "primary before: $old (replica $replica has comment B)"
t0=$(now_ms)
kubectl -n "$NS" delete pod "$old" --wait=false
read_ms= write_ms=
while [ $(( $(now_ms) - t0 )) -lt "$FAILOVER_LIMIT_MS" ]; do
  # A read that answers before the promotion proves nothing: count it once the primary moved
  if [ -z "$read_ms" ] && [ "$(primary)" != "$old" ] && has_comments comment-A-before-import comment-B-before-failover; then
    read_ms=$(( $(now_ms) - t0 ))
  fi
  if [ -n "$read_ms" ] && [ "$(post_comment comment-C-after-failover)" = 201 ]; then
    write_ms=$(( $(now_ms) - t0 ))
    break
  fi
  sleep 0.5
done
new=$(primary)
log "primary after: $new"
kubectl -n "$NS" get pods -l cnpg.io/podRole=instance -o wide | tee -a "$OUT"
kubectl -n "$NS" get cluster pg | tee -a "$OUT"
[ "$new" != "$old" ] || fail "no promotion: the primary is still $old"
[ -n "$read_ms" ] || fail "the API did not read comments A and B within $((FAILOVER_LIMIT_MS / 1000)) s"
[ -n "$write_ms" ] || fail "the API did not accept a write within $((FAILOVER_LIMIT_MS / 1000)) s"
log "PASS automatic promotion: $old -> $new"
log "RESULT reads back (A and B present) $read_ms ms after the delete; first write accepted $write_ms ms after the delete"
log "NOTE both times are upper bounds: polled every 0.5 s plus a kubectl call; the write is tried only after the read passed"
has_comments comment-A-before-import comment-B-before-failover comment-C-after-failover || fail "a comment is missing at the end"
log "PASS comments A, B and C all present after the failover"
