# Capsule

One-time secret links, at [capsule.mesa.black](https://capsule.mesa.black).

Write a password, a code or a few private words. Capsule encrypts it **in your
browser** and gives you a link. Send the link through any app. It opens once,
then the secret is gone for good.

- **Zero knowledge.** AES-256-GCM in the browser (WebCrypto). The key lives in
  the link's `#fragment`, which browsers never send to a server. The server
  only ever holds ciphertext.
- **Read once, atomically.** Opening is a `POST` that checks a proof of the key
  and deletes the capsule in one Redis Lua script. Link previews (which only
  `GET`) cannot burn a capsule; of 20 simultaneous openers exactly one wins.
- **Optional passphrase.** PBKDF2-SHA256, 600 000 iterations, mixed with the
  link key. Five wrong tries destroy the capsule.
- **Nothing kept.** Redis runs without persistence. Logs hold the route only:
  no capsule id, no IP address. After opening, only a 7-day "opened" receipt
  remains for the sender.
- **No trackers.** No cookies, no storage, no third-party request: the content
  security policy forbids it. The page counts it live.
- **Hostile text stays text.** Secrets are rendered with `textContent`;
  invisible and bidirectional control characters are made visible; web
  addresses are flagged and never clickable.

## Verify what your browser runs

Encryption in a web page is only as good as the page: a hacked server could
send a script that leaks the key. So every version of what capsule.mesa.black
serves is sealed before it goes live. The CI builds the server from the
commit, asks it for the page, the script and the style sheet byte for byte,
attests their SHA-256 through Sigstore, and anchors the list in Bitcoin
(OpenTimestamps) on the branch [`seals`](https://github.com/mesa-black/capsule/tree/seals).

Check the files your browser receives:

```sh
curl -sO https://capsule.mesa.black/assets/app.js
gh attestation verify app.js --repo mesa-black/capsule
```

"Verified" means these exact bytes were built by this repository's public CI,
from public code. The same works for `app.css`, and for the page itself
(`curl -s https://capsule.mesa.black/ -o index.html`). The list of digests
of every deployed version, with its timestamp proof, is on `seals`:
the page comes in nine fixed versions (home, capsule and tracking link, in
English, French and Spanish, after `Accept-Language`), all sealed, as are the
preview images:
`ots verify <commit>/SHA256SUMS.ots`.

## Format

```
linkKey  = 32 random bytes                      (in the #fragment)
salt     = SHA-256("capsule-salt-v1" ‖ linkKey)[0:16]           (passphrase only)
key      = linkKey, or SHA-256(linkKey ‖ PBKDF2(passphrase, salt, 600000))
blob     = version(1) ‖ flags(1) ‖ salt ‖ iv(12) ‖ AES-256-GCM(key, text, aad = version ‖ flags ‖ salt)
auth     = SHA-256("capsule-auth-v1" ‖ key)     (proof sent when opening)
```

## Local development

Make uses Podman when available and falls back to Docker. You can override
this with `CONTAINER_ENGINE=docker`. Go and Staticcheck run inside the `dev`
target of `Containerfile`, so they do not need to be installed on the host.
The production image stays separate and minimal.

```sh
make                 # list targets
make install         # build the Go + Staticcheck dev image
make lint            # gofmt check, go vet and Staticcheck
make format          # format Go files
make test            # run Go tests with the race detector
make run             # start Redis and Capsule at http://localhost:8088
make stop            # stop both local containers
```

`make test` uses the in-memory store. CI also runs the test suite against Redis.

The server also accepts these environment settings when you run the production
image:

| Variable      | Default                    | Description                           |
|---------------|----------------------------|---------------------------------------|
| `ADDR`        | `:8080`                    | listen address                        |
| `REDIS_URL`   | `redis://localhost:6379/0` | Redis connection                      |
| `STORE`       |                            | `memory` for a single process         |
| `TRUST_PROXY` |                            | `1` to read `X-Real-Ip` for rate limit |

## Image

```sh
podman build -t capsule -f Containerfile .
podman run --read-only --cap-drop=ALL -e REDIS_URL=redis://… -p 8080:8080 capsule
```

A static binary on distroless, non-root, about 13 MB. The CI builds it for
amd64 and arm64, refuses it on any fixable HIGH or CRITICAL vulnerability,
attests its provenance, then points the deployment at its digest.

## Tests

```sh
go test ./...                                  # memory store
REDIS_URL=redis://localhost:6379/1 go test ./...  # memory and Redis
BASE=http://localhost:8088 node e2e/e2e.mjs    # end to end, independent crypto
```

## Licence

[AGPL-3.0](LICENSE). Anyone who runs a modified Capsule online must publish
their changes. Fonts are under the SIL Open Font License (see
`web/assets/fonts/`).

Capsule is a [BlackMesa](https://mesa.black/services/) tool.
