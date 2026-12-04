# Screenshots of the advanced features

One row per image. Taken 2 Dec 2026 with headless Chromium at 1600x1000 unless stated.

| Image | Feature | What it proves | How it was captured | Date |
|---|---|---|---|---|
| cicd-runs.png | CI/CD with rollback | The deploy run list: run #54 (the deliberately broken nginx config of PR #168) failed at the gate and was undone by run #55, with green deploys before and after. | Public page https://github.com/nabeegh-khan/contentcollab/actions/workflows/deploy.yml, no sign-in, cropped to runs #57 to #52. | 2 Dec 2026 |

## Not yet captured

These need the demo accounts' sign-in, which is typed by hand and is not stored in the repository or the local `.env`, so they were not shot.

| Image | Feature | What it will show |
|---|---|---|
| security-roles.png | Roles | Share form with viewer, commenter, editor. |
| security-viewer-refused.png | Roles | Viewer's comment refused (UI refusal, or API 403 panel if the UI hides the box). |
| security-admin-only.png | Admin-only Operations | Non-admin refused or redirected. |
| realtime-two-windows.png | Realtime | Admin and reviewer side by side, comment visible on both. |
| autoscaling-ops.png | Autoscaling | Workloads card with the api autoscaler (min 2, max 5, current replicas). |
| serverless-compare.png | Serverless | Line diff of two text versions from the DigitalOcean Function. |

Existing screenshots in `docs/evidence/` and the Presentation backup folder are below 1600 px wide (1161 to 1512), so they were not copied.
