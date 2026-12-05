# k8s/base

The manifests both overlays build on (`kustomization.yaml` lists them). One namespace, `contentcollab`.

| File | Holds |
|---|---|
| `namespace.yaml`, `configmap.yaml` | The namespace; non-secret settings with the same keys as the root environment template (INF-2); hosts are Service names (CON-7) |
| `secrets.example.yaml` | The shape of the one Secret, placeholders only. The real Secret file is gitignored and made by `scripts/app-secret.sh` |
| `api.yaml`, `api-rbac.yaml`, `api-drill-rbac.yaml` | API Deployment, Service, autoscaler and disruption budget; what its ServiceAccount may read (D23, D31) and the one write, evicting a pod for the restart drill |
| `web.yaml`, `worker.yaml`, `redis.yaml` | The Nginx client (two replicas, D27), the worker (no Service), Redis (no volume) |
| `postgres-ha.yaml` | The CloudNativePG cluster `pg`, two copies on two nodes (D43); needs the operator in `../cnpg` |
| `postgres.yaml` | The earlier StatefulSet `postgres`, no pods since the cut-over, kept for rollback (D45 C) |
| `backup.yaml` | Nightly `pg_dump` to Spaces (D30) |

Check a change with `kubectl kustomize k8s/doks` and `k8s/minikube`. Every object except the Namespace is in `contentcollab`.
