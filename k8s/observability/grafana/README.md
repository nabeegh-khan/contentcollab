# k8s/observability/grafana

Grafana for the `observability` namespace (ARCHITECTURE D19). `grafana.yaml` is the Deployment and Service; `datasources.yaml` provisions the data sources with fixed uids; `dashboards.yaml` provisions dashboards from `dashboards/`, which cannot be changed in the UI, the repository is the source; `referencegrant.yaml` lets the `grafana` HTTPRoute in `contentcollab` use this Service (#161).
