# docs/evidence

Dated output that backs a claim in the report, `BUILD_LOG.md` or `ARCHITECTURE.md`. Each file name starts with the date it was captured (`YYYY-MM-DD`, or an ISO time for script output). Files are the output as it came, not edited; the entry in `BUILD_LOG.md` for that date says what was run and what it shows.

| Kind | Files |
|---|---|
| Autoscaling and rollouts | `2026-11-11-*` (HPA events and watch, node watch, rollout restart and undo, the load-test CSVs), `2026-11-21-hpa-watch.txt`, `2026-11-21-api-pods-watch.txt`, `2026-11-25-load-*` |
| Persistence and restart | `*-restart-test*.txt`, `*-backup-restore.txt`, `2026-11-23-backup-live.txt`, `2026-11-23-retain.txt`, `2026-11-25-recovery.txt` |
| Database failover and disk | `2026-12-01-db-failover-*`, `2026-12-01-db-ha-headroom.txt`, `2026-12-03-db-failover-doks.txt`, `2026-12-05-kubelet-volume-stats.txt` |
| Real time across pods | `*-cross-replica.txt` |
| Demo path and rehearsals | `2026-11-21-demo-dry-run.txt`, `2026-11-22-demo-path-walk.txt`, `2026-11-23-rehearsal.txt`, `2026-11-28-demo-path.txt` |
| Cluster and operations reads | `2026-11-22-cluster-check.txt`, `2026-11-22-do-alerts.txt`, `2026-11-25-ops-read.txt`, `2026-12-04-cluster-read.txt` |
| Screenshots | `*.png`: sign-in, document and Operations page, upload toast, Grafana embed (`*-ui-*`, `2026-11-25-upload-toast.png`, `2026-11-28-ops-*`) |
| Other | `2026-11-25-serverless-function.txt`, `2026-11-21-upload-check.txt`, `2026-11-21-gateway-body-limit-check.txt`, `2026-11-21-ui*-contrast.txt`, `2026-11-23-cloud-test.txt`, `2026-11-23-rollback.txt` |
| CI/CD | `ci-cd.md`: what the pipeline does and the first live rollback (#70) |

Scripts that write here: `scripts/cross-replica.mjs` and `scripts/db-failover-kind.sh`. The 6 and 25 November load-test results are in `../loadtest/`; the other files were captured by hand from the commands the `BUILD_LOG.md` entry names.
