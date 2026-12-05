# scripts/lib

Shell helpers that other scripts source; they are not run on their own.

- `kube-context.sh`: `require_kube_context <name>` stops unless kubectl's current context is the one named; an empty name stops too, the current context is never assumed (#106, D32, INF-20). Sourced by the scripts that change a cluster.
- `k6-job.sh`: runs a k6 script as a Kubernetes Job, so the load goes through the Service and kube-proxy as real traffic does and nothing is installed on the machine (#69). Used by `../rollout-no-drop.sh`.
