"""The second PostgreSQL copy that takes over on failure (ARCHITECTURE D43, #201).

Run from the repository root:  python3 -m unittest tests.test_db_ha -v
Needs kubectl (for `kubectl kustomize`), network access for the operator's
release manifest, and PyYAML. CI runs it in the `k8s` job.
"""

import subprocess
import unittest
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
CLUSTER = "pg"
OPERATOR_IMAGE = "ghcr.io/cloudnative-pg/cloudnative-pg:1.30.2"


def render(path):
    out = subprocess.run(
        ["kubectl", "kustomize", path],
        cwd=ROOT, check=True, capture_output=True, text=True,
    ).stdout
    return [d for d in yaml.safe_load_all(out) if d]


def one(docs, kind, name):
    found = [d for d in docs if d["kind"] == kind and d["metadata"]["name"] == name]
    if len(found) != 1:
        raise AssertionError(f"expected one {kind}/{name}, found {len(found)}")
    return found[0]


class DatabaseCluster(unittest.TestCase):
    """Both overlays: two instances, one per node, reached through the -rw Service."""

    overlays = ("doks", "minikube")

    @classmethod
    def setUpClass(cls):
        cls.docs = {o: render(f"k8s/{o}") for o in cls.overlays}

    def cluster(self, overlay):
        return one(self.docs[overlay], "Cluster", CLUSTER)

    def test_two_instances(self):
        for o in self.overlays:
            with self.subTest(overlay=o):
                c = self.cluster(o)
                self.assertEqual(c["apiVersion"], "postgresql.cnpg.io/v1")
                self.assertEqual(c["metadata"].get("namespace"), "contentcollab")
                self.assertEqual(c["spec"]["instances"], 2)

    def test_instances_on_different_nodes(self):
        # Required on DOKS (two nodes); preferred on single-node minikube, where a required
        # rule would leave the replica Pending and the Cluster never Ready
        for o, kind in (("doks", "required"), ("minikube", "preferred")):
            with self.subTest(overlay=o):
                aff = self.cluster(o)["spec"].get("affinity", {})
                self.assertIs(aff.get("enablePodAntiAffinity"), True)
                self.assertEqual(aff.get("podAntiAffinityType"), kind)
                self.assertEqual(aff.get("topologyKey"), "kubernetes.io/hostname")

    def test_deleted_primary_shuts_down_fast(self):
        # The default 180 s smart shutdown waited for the API's pooled connections: the first
        # kind failover took 183 s (run 46746571873, D43)
        for o in self.overlays:
            with self.subTest(overlay=o):
                self.assertEqual(self.cluster(o)["spec"].get("smartShutdownTimeout"), 0)

    def test_api_connects_to_the_primary_service(self):
        for o in self.overlays:
            with self.subTest(overlay=o):
                config = one(self.docs[o], "ConfigMap", "app-config")
                self.assertEqual(config["data"]["DB_HOST"], f"{CLUSTER}-rw")

    def test_same_postgres_version_and_size_as_the_statefulset(self):
        for o in self.overlays:
            with self.subTest(overlay=o):
                spec = self.cluster(o)["spec"]
                sts = one(self.docs[o], "StatefulSet", "postgres")
                [old] = sts["spec"]["template"]["spec"]["containers"]
                image, tag = spec["imageName"].rsplit(":", 1)
                self.assertEqual(image, "ghcr.io/cloudnative-pg/postgresql")
                self.assertEqual(tag.split(".")[0], old["image"].rsplit(":", 1)[1].split(".")[0])
                self.assertEqual(spec["resources"], old["resources"])
                self.assertEqual(spec["storage"]["size"], "5Gi")

    def test_imports_the_running_database_once(self):
        for o in self.overlays:
            with self.subTest(overlay=o):
                spec = self.cluster(o)["spec"]
                config = one(self.docs[o], "ConfigMap", "app-config")["data"]
                initdb = spec["bootstrap"]["initdb"]
                self.assertEqual(initdb["database"], config["DB_NAME"])
                self.assertEqual(initdb["secret"]["name"], "pg-app")
                imp = initdb["import"]
                self.assertEqual(imp["type"], "microservice")
                self.assertEqual(imp["databases"], [config["DB_NAME"]])
                [ext] = [e for e in spec["externalClusters"] if e["name"] == imp["source"]["externalCluster"]]
                # The old StatefulSet's Service, not the new cluster's own
                self.assertEqual(ext["connectionParameters"]["host"], "postgres")
                self.assertEqual(ext["connectionParameters"]["dbname"], config["DB_NAME"])
                self.assertEqual(ext["password"], {"name": "app-secrets", "key": "DB_PASSWORD"})
                # The app logs in as the owner: same account as the import reads with
                self.assertEqual(initdb["owner"], ext["connectionParameters"]["user"])

    def test_statefulset_kept_and_not_matched_by_new_pods(self):
        # The old Service selects app=postgres: the new pods must not carry it
        # while the StatefulSet is the import source (D43 Limits)
        for o in self.overlays:
            with self.subTest(overlay=o):
                one(self.docs[o], "StatefulSet", "postgres")
                labels = self.cluster(o)["spec"].get("inheritedMetadata", {}).get("labels", {})
                self.assertNotEqual(labels.get("app"), "postgres")

    def test_old_statefulset_stopped_on_doks_and_kept(self):
        # D45 C: on DOKS nothing reads postgres-0 since the cut-over, so it runs no pod; the
        # StatefulSet, its claim template and so the claim data-postgres-0 and its volume stay, to
        # bring it back with one scale. minikube keeps one copy: the kind failover test imports from it
        sts = one(self.docs["doks"], "StatefulSet", "postgres")
        self.assertEqual(sts["spec"]["replicas"], 0)
        [claim] = sts["spec"]["volumeClaimTemplates"]
        self.assertEqual(claim["metadata"]["name"], "data")
        self.assertEqual(one(self.docs["minikube"], "StatefulSet", "postgres")["spec"]["replicas"], 1)

    def test_owner_may_read_statistics(self):
        # The Operations card runs SET LOCAL ROLE pg_read_all_stats (D41); the owner is not a
        # superuser in the cluster, so it must be a member (D45 A). Login stays on, and no password
        # Secret, so the operator leaves the app's password as it is
        for o in self.overlays:
            with self.subTest(overlay=o):
                spec = self.cluster(o)["spec"]
                owner = spec["bootstrap"]["initdb"]["owner"]
                roles = [r for r in spec.get("managed", {}).get("roles", []) if r["name"] == owner]
                self.assertEqual(len(roles), 1, "the owner is declared once as a managed role")
                role = roles[0]
                self.assertEqual(role.get("ensure", "present"), "present")
                self.assertIs(role.get("login"), True)
                self.assertIn("pg_read_all_stats", role.get("inRoles", []))
                self.assertNotIn("passwordSecret", role)
                self.assertNotIn("disablePassword", role)
                for attribute in ("superuser", "createdb", "createrole", "replication", "bypassrls"):
                    self.assertFalse(role.get(attribute, False), attribute)

    def test_doks_volume_is_retained(self):
        storage = self.cluster("doks")["spec"]["storage"]
        self.assertEqual(storage["storageClass"], "do-block-storage-retain")


class Operator(unittest.TestCase):
    def test_operator_pinned(self):
        docs = render("k8s/cnpg")
        dep = one(docs, "Deployment", "cnpg-controller-manager")
        [c] = dep["spec"]["template"]["spec"]["containers"]
        self.assertEqual(c["image"], OPERATOR_IMAGE)
        # Pinned to the release tag, not the moving release branch
        text = (ROOT / "k8s/cnpg/kustomization.yaml").read_text()
        self.assertIn("/cloudnative-pg/v1.30.2/releases/cnpg-1.30.2.yaml", text)
        crds = {d["metadata"]["name"] for d in docs if d["kind"] == "CustomResourceDefinition"}
        self.assertIn("clusters.postgresql.cnpg.io", crds)


if __name__ == "__main__":
    unittest.main()
