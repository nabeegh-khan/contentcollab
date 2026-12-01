#!/usr/bin/env bash
# The failover test of ARCHITECTURE D43 (#201), on a throwaway kind cluster in CI, never on
# the DOKS cluster. It rehearses the cut-over the way docs/evidence/2026-12-01-db-failover-plan.md
# runs it on DOKS, then kills the primary:
#   1. the app on the old StatefulSet `postgres`; comment A written through the API
#   2. the CloudNativePG Cluster `pg` imports the database from it
#   3. DB_HOST switches to pg-rw; comment A must be there; comment B written
#   4. the primary pod is deleted; time until the API reads and writes again; A and B survive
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
PF_PID=

log() { echo "$(date -u +%H:%M:%S.%3N) $*" | tee -a "$OUT"; }
fail() { log "FAIL $*"; exit 1; }
now_ms() { date +%s%3N; }

stop_forward() { [ -n "$PF_PID" ] && kill "$PF_PID" 2>/dev/null || true; PF_PID=; }
trap stop_forward EXIT

# A port-forward to the Service binds one API pod; restarted after each API rollout
forward() {
  stop_forward
  kubectl -n "$NS" port-forward svc/api "$PORT:3000" >/tmp/pf.log 2>&1 &
  PF_PID=$!
  for _ in $(seq 1 60); do curl -s -o /dev/null "$API/health" && return 0; sleep 1; done
  fail "port-forward to the API did not answer"
}

# The overlay as rendered, with filters: the Cluster kept or dropped, and DB_HOST
render() {
  local keep_cluster=$1 db_host=$2
  kubectl kustomize k8s/minikube |
    yq "select(.kind != \"Cluster\" or $keep_cluster) | (select(.kind == \"ConfigMap\" and .metadata.name == \"app-config\") | .data.DB_HOST) = \"$db_host\""
}

psql_old() { kubectl -n "$NS" exec postgres-0 -- psql -U "$DB_USER" -d contentcollab -tAq -c "$1"; }

token() {
  curl -sf -X POST "$API/api/v1/auth/login" -H 'content-type: application/json' \
    -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" | jq -r .token
}

comments_url() { echo "$API/api/v1/documents/$DOC/versions/$VER/comments"; }

post_comment() {
  curl -sf -o /dev/null -w '%{http_code}' -X POST "$(comments_url)" \
    -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d "{\"body\":\"$1\"}"
}

# 0 when every given marker is in the comment list
has_comments() {
  local body
  body=$(curl -sf --max-time 3 "$(comments_url)" -H "authorization: Bearer $TOKEN") || return 1
  for m in "$@"; do grep -q "$m" <<<"$body" || return 1; done
}

: >"$OUT"
log "kind failover test for D43 (#201), commit ${GITHUB_SHA:-local}"
kubectl get nodes -o wide | tee -a "$OUT"

# --- 1. The app on the old StatefulSet ----------------------------------------------------
kubectl create namespace "$NS" --dry-run=client -o yaml | kubectl apply -f -
kubectl -n "$NS" create secret generic app-secrets \
  --from-literal=DB_USER="$DB_USER" --from-literal=DB_PASSWORD="$DB_PASSWORD" \
  --from-literal=JWT_SECRET=ci-only-jwt --from-literal=SPACES_KEY=none --from-literal=SPACES_SECRET=none \
  --dry-run=client -o yaml | kubectl apply -f -
render false postgres | kubectl apply -f -
kubectl -n "$NS" rollout status statefulset/postgres --timeout=300s
kubectl -n "$NS" rollout status deployment/redis --timeout=300s
kubectl -n "$NS" wait pod -l app=api --for=jsonpath='{.status.phase}'=Running --timeout=300s
# Schema, as the migrate Job does on DOKS (k8s/doks/migrate-job.yaml)
kubectl -n "$NS" exec deploy/api -- sh -c \
  'PGHOST=$DB_HOST PGPORT=$DB_PORT PGDATABASE=$DB_NAME PGUSER=$DB_USER PGPASSWORD=$DB_PASSWORD npm run migrate -- up' >/tmp/migrate.log 2>&1 ||
  { cat /tmp/migrate.log; fail "migrations"; }
kubectl -n "$NS" rollout status deployment/api --timeout=300s
forward
curl -sf -X POST "$API/api/v1/auth/register" -H 'content-type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\",\"displayName\":\"Failover\"}" >/dev/null
TOKEN=$(token)
[ -n "$TOKEN" ] && [ "$TOKEN" != null ] || fail "login"
# A document and version without Spaces: rows only, as an upload would leave them
OWNER=$(psql_old "SELECT id FROM users WHERE email = '$EMAIL'")
DOC=$(psql_old "INSERT INTO documents (title, owner_id) VALUES ('failover', '$OWNER') RETURNING id")
VER=$(psql_old "INSERT INTO document_versions (document_id, number, filename, content_type, size, checksum, object_key, uploaded_by) VALUES ('$DOC', 1, 'f.txt', 'text/plain', 1, 'x', 'documents/x', '$OWNER') RETURNING id")
psql_old "UPDATE documents SET current_version_id = '$VER' WHERE id = '$DOC'" >/dev/null
[ "$(post_comment comment-A-before-import)" = 201 ] || fail "comment A"
log "PASS comment A written on the old StatefulSet"

# --- 2. Import into the CloudNativePG cluster ---------------------------------------------
kubectl -n "$NS" create secret generic pg-app --type=kubernetes.io/basic-auth \
  --from-literal=username="$DB_USER" --from-literal=password="$DB_PASSWORD" \
  --dry-run=client -o yaml | kubectl apply -f -
t=$(now_ms)
render true postgres | yq 'select(.kind == "Cluster")' | kubectl apply -f -
kubectl -n "$NS" wait cluster/pg --for=condition=Ready --timeout=900s ||
  { kubectl -n "$NS" get cluster pg -o yaml | tail -40; kubectl -n "$NS" get pods -o wide; fail "cluster pg not ready"; }
log "PASS cluster pg ready with 2 instances, import included, in $(( ($(now_ms) - t) / 1000 )) s"
kubectl -n "$NS" get pods -l cnpg.io/cluster=pg -o wide | tee -a "$OUT"
nodes=$(kubectl -n "$NS" get pods -l cnpg.io/cluster=pg -o jsonpath='{range .items[*]}{.spec.nodeName}{"\n"}{end}' | sort -u | wc -l)
[ "$nodes" = 2 ] || fail "the two instances share a node"
log "PASS the two instances run on two different nodes"

# --- 3. Switch the app to pg-rw -----------------------------------------------------------
render true pg-rw | kubectl apply -f -
kubectl -n "$NS" rollout restart deployment/api
kubectl -n "$NS" rollout status deployment/api --timeout=300s
forward
TOKEN=$(token)
has_comments comment-A-before-import || fail "comment A missing after the import"
log "PASS comment A read back through pg-rw (import kept the data)"
[ "$(post_comment comment-B-before-failover)" = 201 ] || fail "comment B"
log "PASS comment B written through pg-rw"

# --- 4. Delete the primary ----------------------------------------------------------------
old=$(kubectl -n "$NS" get cluster pg -o jsonpath='{.status.currentPrimary}')
log "primary before: $old"
t0=$(now_ms)
kubectl -n "$NS" delete pod "$old" --wait=false
read_ms= write_ms=
for _ in $(seq 1 600); do
  if [ -z "$read_ms" ] && has_comments comment-A-before-import comment-B-before-failover; then
    # A read that answers before the pod is gone proves nothing; wait until it is terminating
    if [ "$(kubectl -n "$NS" get cluster pg -o jsonpath='{.status.currentPrimary}')" != "$old" ]; then
      read_ms=$(( $(now_ms) - t0 ))
    fi
  fi
  if [ -n "$read_ms" ] && [ -z "$write_ms" ] && [ "$(post_comment comment-C-after-failover || true)" = 201 ]; then
    write_ms=$(( $(now_ms) - t0 ))
    break
  fi
  sleep 0.5
done
new=$(kubectl -n "$NS" get cluster pg -o jsonpath='{.status.currentPrimary}')
log "primary after: $new"
kubectl -n "$NS" get pods -l cnpg.io/cluster=pg -o wide | tee -a "$OUT"
kubectl -n "$NS" get cluster pg | tee -a "$OUT"
[ "$new" != "$old" ] || fail "no promotion: the primary is still $old"
[ -n "$read_ms" ] || fail "the API did not read comments A and B within 300 s"
[ -n "$write_ms" ] || fail "the API did not accept a write within 300 s"
log "PASS automatic promotion: $old -> $new"
log "RESULT reads back (A and B present) $read_ms ms after the delete; first write accepted $write_ms ms after the delete"
has_comments comment-A-before-import comment-B-before-failover comment-C-after-failover || fail "a comment is missing at the end"
log "PASS comments A, B and C all present after the failover"
