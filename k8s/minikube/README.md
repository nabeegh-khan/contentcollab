# k8s/minikube

The overlay for a laptop: `kubectl apply -k k8s/minikube`. One API replica with the image built inside minikube and a NodePort (`minikube service api -n contentcollab`), no Gateway. `api-patch.yaml` sets that; `web-patch.yaml` and `worker-patch.yaml` use the locally built images, never pulled; `postgres-ha-patch.yaml` makes the two-node anti-affinity of the database a preference, because minikube has one node (D43). The cluster overlay is [`../doks`](../doks).
