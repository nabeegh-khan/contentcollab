# k8s/doks/datadog

JSON to import into Datadog by hand: `dashboard.json` (requests, errors and logs per route from the API's `/metrics` and the JSON request log) and `monitor-error-rate.json` (the error-rate monitor). The agent itself is installed by `scripts/cluster-up.sh` with `../datadog-values.yaml` (#27).
