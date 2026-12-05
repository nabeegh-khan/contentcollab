# k8s/doks

The overlay for the DigitalOcean Kubernetes cluster: `kubectl apply -k k8s/doks` (the deploy workflow does this; `scripts/cluster-up.sh` builds the cluster).

| File | Holds |
|---|---|
| `kustomization.yaml` | The base, the patches below and the `graceful-drain` component |
| `gateway.yaml` | One Gateway terminating TLS; routes `/api` and `/socket.io` to the API, `/` to the web client, and the Grafana route (D11, D27) |
| `cluster-issuer.yaml` | Let's Encrypt through cert-manager; not in the kustomization, `cluster-up.sh` fills in the email and applies it once |
| `postgres-ha-storage-patch.yaml`, `postgres-storage-patch.yaml` | DigitalOcean block storage that outlives a deleted claim (D15, D43) |
| `grafana-link-patch.yaml` | `GRAFANA_URL` for the Operations page (#161) |
| `migrate-job.yaml` | Runs `api/migrations` before each rollout; not in the kustomization, `deploy.yml` applies it (D20) |
| `datadog-values.yaml`, `datadog/` | Datadog agent values; a dashboard and an error-rate monitor as JSON to import (#27) |

The laptop overlay is [`../minikube`](../minikube).
