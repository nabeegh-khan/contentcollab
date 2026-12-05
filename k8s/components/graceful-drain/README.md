# k8s/components/graceful-drain

`api-prestop.yaml` adds a `preStop` sleep to the API container. Removal from the EndpointSlices runs at the same time as the kubelet stops the pod, and the API refuses new connections on SIGTERM, so the sleep lets kube-proxy and the Gateway stop sending it traffic first. Used by `../../doks/kustomization.yaml` (D14, #69); `scripts/rollout-no-drop.sh` checks that a rolling update drops no request.
