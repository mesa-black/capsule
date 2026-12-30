# Capsule: a static Go binary on distroless, non-root, nothing else.
# The web files are embedded in the binary (go:embed). Base images pinned by
# digest: a rebuild uses the same bytes until we change the line.
FROM --platform=$BUILDPLATFORM docker.io/library/golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
COPY web ./web
ARG TARGETOS TARGETARCH
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags="-s -w" -o /capsule .

# Local development toolchain. This target is not part of the production image.
FROM --platform=$BUILDPLATFORM docker.io/library/golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS dev
WORKDIR /src
RUN apk add --no-cache build-base
ARG STATICCHECK_VERSION=2026.2.2
RUN go install honnef.co/go/tools/cmd/staticcheck@${STATICCHECK_VERSION}

FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab AS runtime
COPY --from=build /capsule /capsule
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/capsule"]

