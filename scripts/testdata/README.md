# scripts/testdata

Stand-in command-line tools for the script tests (`../*.test.mjs`). `../stub-lib.mjs` puts one of these on `PATH` in place of the real `kubectl`, `doctl`, `helm`, `aws`, `git` or `curl`, so a test never reaches a cluster or a cloud account. Each stub logs its arguments to `$STUB_DIR` and answers from `STUB_*` environment variables, listed in the comment at the top of the file.

| Stub | Used by |
|---|---|
| `kubectl-stub.sh` | `app-secret.test.mjs` |
| `preflight-kubectl-stub.sh`, `preflight-curl-stub.sh` | `demo-preflight.test.mjs` |
| `doctl-stub.sh` | `do-project.test.mjs` |
| `context-kubectl-stub.sh`, `context-helm-stub.sh`, `context-doctl-stub.sh`, `context-git-stub.sh` | `kube-context.test.mjs` |
| `pv-retain-kubectl-stub.sh` | `pv-retain.test.mjs` |
| `restart-kubectl-stub.sh` | `restart-test.test.mjs` |
| `k6-kubectl-stub.sh` | `rollout-no-drop.test.mjs` |
| `aws-stub.sh`, `curl-stub.sh` | `spaces-verify.test.mjs` |
