GO ?= go
STATICCHECK_VERSION ?= 2026.2.2
GOBIN ?= $(shell $(GO) env GOPATH)/bin
STATICCHECK ?= $(GOBIN)/staticcheck

.PHONY: install run test lint format format-check

install:
	$(GO) mod download
	GOBIN="$(GOBIN)" $(GO) install honnef.co/go/tools/cmd/staticcheck@$(STATICCHECK_VERSION)

run:
	$(GO) run .

test:
	$(GO) test -race -count=1 ./...

lint: format-check
	$(GO) vet ./...
	$(STATICCHECK) ./...

format:
	$(GO) fmt ./...

format-check:
	@unformatted="$$(gofmt -l .)"; if [ -n "$$unformatted" ]; then printf '%s\n' "$$unformatted"; exit 1; fi
