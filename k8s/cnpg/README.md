# k8s/cnpg

The CloudNativePG operator, the release manifest as published, pinned to tag v1.30.2 (ARCHITECTURE D43, #201). It is cluster-wide (namespace `cnpg-system`, CRDs), so it is installed once by hand, like the ClusterIssuer, and not by the deploy workflow. The database cluster that uses it is `../base/postgres-ha.yaml`.
