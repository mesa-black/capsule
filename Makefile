.DEFAULT_GOAL := help

CONTAINER_ENGINE ?= $(shell if command -v podman >/dev/null 2>&1; then printf podman; elif command -v docker >/dev/null 2>&1; then printf docker; else printf podman; fi)
DEV_IMAGE ?= capsule-dev:local
STATICCHECK_VERSION ?= 2026.2.2
DEV_RUN = $(CONTAINER_ENGINE) run --rm -v "$(CURDIR):/src" -v capsule-gomod:/go/pkg/mod -v capsule-gocache:/root/.cache/go-build -w /src $(DEV_IMAGE)

.PHONY: help install run stop test lint format format-check

help: ## List available targets
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  %-14s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## Build the Go + Staticcheck development image
	$(CONTAINER_ENGINE) build --target dev --build-arg STATICCHECK_VERSION=$(STATICCHECK_VERSION) -f Containerfile -t $(DEV_IMAGE) .
	$(DEV_RUN) go mod download

run: install ## Run Capsule and Redis locally
	CONTAINER_ENGINE=$(CONTAINER_ENGINE) DEV_IMAGE=$(DEV_IMAGE) ./dev.sh

stop: ## Stop the local Capsule and Redis containers
	$(CONTAINER_ENGINE) stop capsule-app capsule-redis

test: install ## Run Go tests with the race detector
	$(DEV_RUN) go test -race -count=1 ./...

lint: install format-check ## Check formatting, go vet, and Staticcheck
	$(DEV_RUN) go vet ./...
	$(DEV_RUN) staticcheck ./...

format: install ## Format Go files
	$(DEV_RUN) go fmt ./...

format-check: install ## Check gofmt formatting
	@$(DEV_RUN) sh -c 'unformatted="$$(gofmt -l .)"; if [ -n "$$unformatted" ]; then printf "%s\n" "$$unformatted"; exit 1; fi'
