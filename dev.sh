#!/bin/sh
# Local stack: Redis without persistence (nothing on disk) and the app,
# both in throwaway containers. http://localhost:8088
set -eu
cd "$(dirname "$0")"
podman network exists capsule-dev || podman network create capsule-dev >/dev/null
podman run -d --rm --name capsule-redis --network capsule-dev --platform "linux/$(uname -m | sed s/x86_64/amd64/)" \
  docker.io/library/redis:7.4.12-alpine redis-server --save '' --appendonly no >/dev/null
podman run -d --rm --name capsule-app --network capsule-dev -p 127.0.0.1:8088:8080 \
  -v "$PWD:/src" -v capsule-gomod:/go/pkg/mod -v capsule-gocache:/root/.cache/go-build -w /src \
  -e REDIS_URL=redis://capsule-redis:6379/0 \
  docker.io/library/golang:alpine go run . >/dev/null
echo "starting… http://localhost:8088   (stop: podman stop capsule-app capsule-redis)"
