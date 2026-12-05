# k8s/observability/prometheus

Prometheus for the `observability` namespace (D19): `prometheus.yaml` (one replica, 24 hours on an emptyDir) and `prometheus.yml` (the scrape jobs). `alert-rules.yml` holds the rules of D48 (5xx, p95 latency, container restarts, database disk); they show on Prometheus's alerts page and as a count on the Operations page, and send no email. `alert-rules.test.yml` and `dashboard.test.yml` are `promtool test rules` unit tests that CI runs together with `promtool check config`.
