# .github

Repository automation. Everything is in [`workflows/`](workflows/README.md):

| Workflow | Runs | Does |
|---|---|---|
| `ci.yml` | Every pull request to `main`; `deploy.yml` also calls it | Jobs `api`, `test` (PostgreSQL and Redis service containers), `k8s` (manifest rendering and validation), `observability` (promtool), `worker`, `functions`, `scripts`, `docker`, `web`, `web-test` |
| `deploy.yml` | A push to `main` that touches `api/**`, `worker/**`, `k8s/**` or the workflow | Builds the images, tags them with the commit SHA, runs migrations, rolls out on DigitalOcean Kubernetes, rolls back if the rollout fails (details: [`docs/evidence/ci-cd.md`](../docs/evidence/ci-cd.md)) |
| `db-failover.yml` | A pull request that touches `k8s/**`, `scripts/db-failover-kind.sh` or the workflow; or by hand | The two-copy database failover test on a throwaway kind cluster (ARCHITECTURE D43) |
| `project-board.yml` | An issue is assigned or a pull request opens or is sent for review | Moves the card on the project board |

Cluster credentials and tokens are repository secrets, never files in the repository.
