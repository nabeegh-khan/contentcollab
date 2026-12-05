# tests/testdata

`deploy-kubectl-stub.sh`: a stand-in `kubectl` for `../test_deploy_undo.py`. It keeps what is applied and is driven by files in `$STUB_DIR` (for example `apply-changes` and `apply-fails`), so the rollback step of `deploy.yml` can be tested without a cluster.
