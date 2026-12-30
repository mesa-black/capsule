#!/bin/sh
# Local stack: Redis without persistence (nothing on disk) and Capsule,
# both in throwaway containers. http://localhost:8088
set -eu
cd "$(dirname "$0")"
CONTAINER_ENGINE=${CONTAINER_ENGINE:-podman}
DEV_IMAGE=${DEV_IMAGE:-capsule-dev:local}
if ! "$CONTAINER_ENGINE" network inspect capsule-dev >/dev/null 2>&1; then
  "$CONTAINER_ENGINE" network create capsule-dev >/dev/null
fi
"$CONTAINER_ENGINE" run -d --rm --name capsule-redis --network capsule-dev --platform "linux/$(uname -m | sed s/x86_64/amd64/)" \
  docker.io/library/redis:7.4.12-alpine redis-server --save '' --appendonly no >/dev/null
"$CONTAINER_ENGINE" run -d --rm --name capsule-app --network capsule-dev -p 127.0.0.1:8088:8080 \
  -v "$PWD:/src" -v capsule-gomod:/go/pkg/mod -v capsule-gocache:/root/.cache/go-build -w /src \
  -e REDIS_URL=redis://capsule-redis:6379/0 \
  "$DEV_IMAGE" go run . >/dev/null
echo "starting… http://localhost:8088   (stop: $CONTAINER_ENGINE stop capsule-app capsule-redis)"
