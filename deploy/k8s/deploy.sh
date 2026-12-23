#!/usr/bin/env bash
# Puts EV Spot and its service mesh on the cluster that kubectl points at:  ./deploy.sh <image tag>
# Needs kubectl, istioctl 1.32, secrets.env beside this file, and the TLS secret evspot-tls in istio-system.
# OVERLAY (a folder of overlays/) and IMAGE_PREFIX are for CI and for a registry of your own. TRACE_PERCENT is the share of
# the requests that is traced.
set -euo pipefail

TAG="${1:?usage: deploy.sh <image tag>}"
PREFIX="${IMAGE_PREFIX:-ghcr.io/edwindevgit1/ev-spot}"
TRACE_PERCENT="${TRACE_PERCENT:-5}"
cd "$(dirname "$0")"
FOLDER="${OVERLAY:+overlays/$OVERLAY}"
FOLDER="${FOLDER:-base}"
[ -f secrets.env ] || { echo "No secrets.env in $(pwd). Copy secrets.example.env and fill it in." >&2; exit 1; }
if grep -qE '^[A-Z_]+=$' secrets.env; then echo "secrets.env has empty values." >&2; exit 1; fi

echo "Cluster: $(kubectl config current-context)"
istioctl install -y -f istio.yaml
if [ "$FOLDER" = base ] && ! kubectl -n istio-system get secret evspot-tls >/dev/null 2>&1; then
  echo "No certificate: kubectl -n istio-system create secret tls evspot-tls --cert=... --key=..." >&2
  exit 1
fi

kubectl apply -f base/namespace.yaml
# Pods read it when they start: after a change, restart them (kubectl -n evspot rollout restart deployment).
kubectl -n evspot create secret generic evspot-secrets --from-env-file=secrets.env --dry-run=client -o yaml | kubectl apply -f -

work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT
# The name matters: istioctl passes over a file that does not end in .yaml, and then finds nothing wrong with it.
manifests="$work/evspot.yaml"
# The files name every image as :latest. A release is one exact tag for all of them.
kubectl kustomize "$FOLDER" | sed -E "s#ghcr\.io/edwindevgit1/ev-spot-([a-z-]+):latest#$PREFIX-\1:$TAG#" >"$manifests"
{ echo "---"; sed -E "s#(randomSamplingPercentage:) .*#\1 $TRACE_PERCENT#" telemetry.yaml; } >>"$manifests"
# The mesh's own check of the policies and routes, before anything changes. An error stops the deployment.
istioctl analyze --failure-threshold Error -n evspot "$manifests"
# And the cluster's own: every object is tried without being kept, so a mistake in one does not leave half a deployment behind.
kubectl apply --dry-run=server -f "$manifests" >/dev/null
kubectl apply -f "$manifests"

for kind in statefulset deployment; do
  for name in $(kubectl -n evspot get "$kind" -o name); do kubectl -n evspot rollout status "$name" --timeout=300s; done
done
kubectl -n evspot get pods
