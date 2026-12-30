.DEFAULT_GOAL := help

GO ?= go
STATICCHECK_VERSION ?= 2026.2.2
GOBIN ?= $(shell $(GO) env GOPATH)/bin
STATICCHECK ?= $(GOBIN)/staticcheck

.PHONY: help install run test lint format format-check

help: ## Affiche les cibles disponibles
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  %-14s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## Installe les dépendances et Staticcheck
	$(GO) mod download
	GOBIN="$(GOBIN)" $(GO) install honnef.co/go/tools/cmd/staticcheck@$(STATICCHECK_VERSION)

run: ## Lance Capsule en local (Redis doit tourner)
	$(GO) run .

test: ## Lance les tests Go avec le détecteur de courses
	$(GO) test -race -count=1 ./...

lint: format-check ## Vérifie le format, go vet et Staticcheck
	$(GO) vet ./...
	$(STATICCHECK) ./...

format: ## Reformate les fichiers Go
	$(GO) fmt ./...

format-check: ## Vérifie le formatage gofmt
	@unformatted="$$(gofmt -l .)"; if [ -n "$$unformatted" ]; then printf '%s\n' "$$unformatted"; exit 1; fi
