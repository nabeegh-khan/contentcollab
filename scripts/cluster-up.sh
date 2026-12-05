#!/usr/bin/env bash
# Brings up the DigitalOcean Kubernetes cluster and everything the doks overlay
# expects: the Gateway API CRDs, NGINX Gateway Fabric, cert-manager with a
# Let's Encrypt issuer, and the app Secret. Repeatable: every step is
# idempotent, so re-running after a failure is safe (INF-3).
#
# Needs: doctl (authenticated with `doctl auth init`), kubectl, helm.
# Creates billable resources: two US$18 nodes and one US$12 load balancer,
# about US$48 a month for the cluster alone; US$54 with Spaces and the database
# volume (docs/ARCHITECTURE.md). Run `scripts/cluster-down.sh` after grading (INF-7).
set -euo pipefail
cd "$(dirname "$0")/.."   # paths below are relative to the repository root

: "${CLUSTER_NAME:=contentcollab}"
: "${REGION:=nyc3}"   # the live cluster is in nyc3: tor1 returned 422 "insufficient capacity" for the three sizes tried (D13); Spaces stays in tor1
: "${NODE_SIZE:=s-2vcpu-2gb}"   # smallest size that runs two api pods plus postgres comfortably
: "${NODE_COUNT:=2}"
: "${LETSENCRYPT_EMAIL:?set LETSENCRYPT_EMAIL to the address Lets Encrypt notifies about expiry}"
: "${SECRETS_FILE:=k8s/base/secrets.yaml}"   # git-ignored copy of secrets.example.yaml with real values
: "${DATADOG_API_KEY:=}"                      # optional: empty skips the Datadog agent
: "${DATADOG_SITE:=datadoghq.com}"            # the account's site: datadoghq.eu, us3.datadoghq.com, ...

NGF_VERSION="v2.9.0"            # https://docs.nginx.com/nginx-gateway-fabric/install/helm/
CERT_MANAGER_VERSION="v1.19.2"  # https://cert-manager.io/docs/installation/helm/
DATADOG_CHART_VERSION="3.269.1" # https://github.com/DataDog/helm-charts/blob/main/charts/datadog/Chart.yaml (8 Nov 2026)

for tool in doctl kubectl helm; do
  command -v "$tool" >/dev/null || { echo "missing: $tool"; exit 1; }
done
[ -f "$SECRETS_FILE" ] || { echo "missing $SECRETS_FILE: copy k8s/base/secrets.example.yaml and fill in real values"; exit 1; }

# 1. Cluster: created once; later runs find it and move on
if ! doctl kubernetes cluster get "$CLUSTER_NAME" >/dev/null 2>&1; then
  doctl kubernetes cluster create "$CLUSTER_NAME" \
    --region "$REGION" \
    --node-pool "name=default;size=$NODE_SIZE;count=$NODE_COUNT" \
    --wait
fi
# Writes the cluster's credentials into ~/.kube/config and selects it
doctl kubernetes cluster kubeconfig save "$CLUSTER_NAME"
# doctl selects "the newest cluster in your account", so confirm it is this one before anything is applied (#106, D32)
region=$(doctl kubernetes cluster get "$CLUSTER_NAME" --format Region --no-header)
source scripts/lib/kube-context.sh
require_kube_context "${KUBE_CONTEXT:-do-$region-$CLUSTER_NAME}"
kubectl get nodes

# 2. Gateway API CRDs (standard channel) and the NGINX controller.
#    Creating a Gateway later makes the controller provision a DigitalOcean
#    load balancer in front of it.
kubectl kustomize "https://github.com/nginx/nginx-gateway-fabric/config/crd/gateway-api/standard?ref=$NGF_VERSION" | kubectl apply -f -
helm upgrade --install ngf oci://ghcr.io/nginx/charts/nginx-gateway-fabric \
  --version "${NGF_VERSION#v}" --create-namespace -n nginx-gateway \
  --set nginxGateway.productTelemetry.enable=false # vendor usage reporting; unused, and its export fails (BUILD_LOG.md)

# 3. cert-manager, with Gateway API support so the HTTP-01 challenge can be
#    answered through an HTTPRoute instead of an Ingress
helm upgrade --install cert-manager oci://quay.io/jetstack/charts/cert-manager \
  --version "$CERT_MANAGER_VERSION" --create-namespace -n cert-manager \
  --set crds.enabled=true \
  --set config.apiVersion=controller.config.cert-manager.io/v1alpha1 \
  --set config.kind=ControllerConfiguration \
  --set config.enableGatewayAPI=true
for d in cert-manager cert-manager-cainjector cert-manager-webhook; do
  # The webhook comes up after the controller; applying the issuer before it
  # answers fails the first run (cert-manager docs, "Verifying the installation")
  kubectl -n cert-manager rollout status "deployment/$d" --timeout=120s
done

# 4. Namespace, Secret, issuer, then the application
kubectl apply -f k8s/base/namespace.yaml
kubectl apply -f "$SECRETS_FILE"
sed "s|LETSENCRYPT_EMAIL|$LETSENCRYPT_EMAIL|" k8s/doks/cluster-issuer.yaml | kubectl apply -f -   # | delimiter: an address may contain & or /
# 4b. The application, pinned to an image CI built, never :latest (INF-9;
#     L8 p67, p73). IMAGE_TAG defaults to the newest commit on main that
#     deploy.yml builds for; the registry is checked before anything applies.
git fetch -q origin main
: "${IMAGE_TAG:=$(git log -1 --format=%H origin/main -- api worker k8s .github/workflows/deploy.yml)}"   # the paths deploy.yml runs on
# deploy.yml tags images with the full commit SHA; anything else (empty, a
# branch name, characters sed would read) stops here
[[ "$IMAGE_TAG" =~ ^[0-9a-f]{40}$ ]] || { echo "IMAGE_TAG '$IMAGE_TAG' is not a full commit SHA"; exit 1; }
app='ghcr.io/nabeegh-khan/contentcollab-[a-z0-9-]*'   # every app image repository
rendered=$(kubectl kustomize k8s/doks | sed "s#\($app\):unpinned#\1:$IMAGE_TAG#g")
# If the base tag ever changes, the sed above matches nothing: every app image
# reference (tagged, tagless or by digest) must now end in this tag
unpinned=$(printf '%s\n' "$rendered" | grep -o "${app}[^[:space:]\"]*" | grep -v ":$IMAGE_TAG\$" || true)
[ -z "$unpinned" ] || { echo "images not pinned to $IMAGE_TAG: $unpinned"; exit 1; }
for repo in $(printf '%s\n' "$rendered" | grep -o "$app" | sort -u); do
  name=${repo#ghcr.io/}
  token=$(curl -fsS "https://ghcr.io/token?scope=repository:$name:pull" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
  code=$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $token" \
    -H "Accept: application/vnd.oci.image.index.v1+json,application/vnd.docker.distribution.manifest.v2+json" \
    "https://ghcr.io/v2/$name/manifests/$IMAGE_TAG")
  [ "$code" = "200" ] || { echo "no image $repo:$IMAGE_TAG in the registry (HTTP $code); set IMAGE_TAG to a commit deploy.yml built"; exit 1; }
done
# On a new cluster the Cluster pg bootstraps by importing from the old StatefulSet's Service, and the
# DOKS overlay runs that StatefulSet with no pod (D45 C): during the first bootstrap, run
#   kubectl -n contentcollab scale statefulset postgres --replicas=1
# until pg is Ready, then scale it back to 0
printf '%s\n' "$rendered" | kubectl apply -f -
kubectl -n contentcollab rollout status deployment/api --timeout=180s

# 5. Where the world reaches it. The Gateway's address is the load balancer;
#    an A record for contentcollab.app at the registrar points there.
echo "Waiting for the Gateway address (load balancer provisioning takes a few minutes)"
for _ in $(seq 1 30); do
  addr=$(kubectl -n contentcollab get gateway contentcollab -o jsonpath='{.status.addresses[0].value}' 2>/dev/null || true)
  [ -n "$addr" ] && break
  sleep 10
done
if [ -z "$addr" ]; then
  echo "Gateway address not assigned yet: kubectl -n contentcollab get gateway"
else
  echo "Gateway address: $addr"
  echo "Next: A record contentcollab.app to $addr at the registrar. The certificate is issued on the first HTTPS request."
fi
echo "For CI rollouts: set the repository secret DIGITALOCEAN_ACCESS_TOKEN; set the variable SMOKE_URL once DNS and TLS work"

# 6. Datadog agent (#27), only when an API key is in the environment. Last, so
#    the app and the Gateway address never wait on it or fail with it. The key
#    goes into a Secret; the chart reads it from there (SEC-1).
if [ -n "$DATADOG_API_KEY" ]; then
  # The key is sent to api.$DATADOG_SITE below, so the site must be one of
  # Datadog's own (docs.datadoghq.com/getting_started/site, 10 Nov 2026); the
  # key goes inside double quotes in YAML, so letters and digits only
  case "$DATADOG_SITE" in
    datadoghq.com|us3.datadoghq.com|us5.datadoghq.com|datadoghq.eu|ddog-gov.com|us2.ddog-gov.com|ap1.datadoghq.com|ap2.datadoghq.com|uk1.datadoghq.com) ;;
    *) echo "DATADOG_SITE '$DATADOG_SITE' is not a Datadog site (datadoghq.com, datadoghq.eu, us3.datadoghq.com, ...)"; exit 1 ;;
  esac
  [[ "$DATADOG_API_KEY" =~ ^[A-Za-z0-9]+$ ]] || { echo "DATADOG_API_KEY has characters other than letters and digits: check what was pasted"; exit 1; }
  # A wrong key or site would otherwise install cleanly and send nothing.
  # 200 = valid, 403 = invalid (GET /api/v1/validate, Datadog API spec)
  code=$(printf 'DD-API-KEY: %s\n' "$DATADOG_API_KEY" | curl -s --max-time 15 -o /dev/null -w '%{http_code}' -H @- \
    "https://api.$DATADOG_SITE/api/v1/validate" || true)   # 000 when the site is unreachable
  [ "$code" = "200" ] || { echo "Datadog rejected DATADOG_API_KEY at api.$DATADOG_SITE (HTTP $code): check the key and DATADOG_SITE"; exit 1; }
  kubectl create namespace datadog --dry-run=client -o yaml | kubectl apply -f -
  # On a re-run the agents read the key from the Secret only when they start,
  # and helm leaves them running when the values are unchanged; so every re-run
  # restarts them (a short gap in agent data), whether or not the key changed
  installed=false
  helm status datadog-agent -n datadog >/dev/null 2>&1 && installed=true
  # Through stdin (printf is a shell builtin), so the key is never in a
  # process argument list; works the same in Git Bash on Windows. Server-side
  # apply under its own field manager: with kubectl's default manager the
  # last-applied-configuration annotation, a second copy, is still written
  printf 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: datadog-secret\n  namespace: datadog\nstringData:\n  api-key: "%s"\n' "$DATADOG_API_KEY" \
    | kubectl apply --server-side --field-manager=cluster-up -f -
  helm upgrade --install datadog-agent datadog --repo https://helm.datadoghq.com \
    --version "$DATADOG_CHART_VERSION" -n datadog -f k8s/doks/datadog-values.yaml \
    --set datadog.site="$DATADOG_SITE" --wait --timeout 5m
  if [ "$installed" = true ]; then
    kubectl -n datadog rollout restart daemonset/datadog-agent deployment/datadog-agent-cluster-agent
    kubectl -n datadog rollout status daemonset/datadog-agent --timeout=300s
    kubectl -n datadog rollout status deployment/datadog-agent-cluster-agent --timeout=300s
  fi
else
  echo "DATADOG_API_KEY not set: Datadog agent not installed (#27)"
fi
