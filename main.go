// Capsule: one-time secret links. The browser encrypts; the server keeps a
// ciphertext it cannot read, hands it over once, and forgets it.
package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/redis/go-redis/v9"
)

//go:embed web
var webFS embed.FS

const (
	maxBody       = 128 << 10 // request bodies
	maxCiphertext = 96 << 10  // base64url characters, ~70 KiB of ciphertext
	maxFails      = 5         // wrong passphrases before a capsule is destroyed
	tombstoneTTL  = 7 * 24 * time.Hour
)

var (
	allowedTTL   = map[int]bool{3600: true, 86400: true, 604800: true}
	idRe         = regexp.MustCompile(`^[A-Za-z0-9_-]{22}$`)
	authRe       = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)
	ctRe         = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)
	errCollision = errors.New("capsule id collision")
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	slog.SetDefault(logger)

	var store Store
	switch os.Getenv("STORE") {
	case "memory":
		store = NewMemStore(tombstoneTTL, maxFails)
		slog.Warn("in-memory store: capsules are lost at restart and not shared between instances")
	default:
		opt, err := redis.ParseURL(envOr("REDIS_URL", "redis://localhost:6379/0"))
		if err != nil {
			slog.Error("REDIS_URL", "err", err)
			os.Exit(1)
		}
		store = &RedisStore{rdb: redis.NewClient(opt), tombstone: tombstoneTTL, maxFails: maxFails}
	}

	srv := &http.Server{
		Addr:              envOr("ADDR", ":8080"),
		Handler:           newServer(store, os.Getenv("TRUST_PROXY") == "1"),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	go func() {
		slog.Info("listening", "addr", srv.Addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("server", "err", err)
			os.Exit(1)
		}
	}()
	<-ctx.Done()
	shut, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(shut)
}

func envOr(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

type server struct {
	store      Store
	limitWrite *limiter // creating capsules
	limitOpen  *limiter // opening attempts
	trustProxy bool
	pages      map[string][]byte // kind.lang, see pages.go
}

func newServer(store Store, trustProxy bool) http.Handler {
	index, err := webFS.ReadFile("web/index.html")
	if err != nil {
		panic(err)
	}
	// Each asset link carries a hash of the file: a new version has a new
	// address, so no browser can pair a new page with an old script.
	for _, name := range []string{"app.js", "app.css"} {
		index = bytes.ReplaceAll(index, []byte(`"/assets/`+name+`"`), []byte(`"/assets/`+name+`?v=`+assetVersion(name)+`"`))
	}
	s := &server{
		store:      store,
		limitWrite: newLimiter(30, time.Hour),
		limitOpen:  newLimiter(60, time.Minute),
		trustProxy: trustProxy,
		pages:      buildPages(index),
	}
	assets, _ := fs.Sub(webFS, "web/assets")
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", s.page)
	mux.HandleFunc("GET /c/{id}", s.page)
	mux.HandleFunc("GET /r/{id}", s.page)
	mux.Handle("GET /assets/", http.StripPrefix("/assets/", cacheAssets(http.FileServerFS(assets))))
	mux.HandleFunc("POST /api/capsules", s.create)
	mux.HandleFunc("GET /api/capsules/{id}", s.peek)
	mux.HandleFunc("POST /api/capsules/{id}/open", s.open)
	mux.HandleFunc("POST /api/capsules/{id}/receipt", s.receipt)
	mux.HandleFunc("GET /healthz", s.health)
	mux.HandleFunc("GET /robots.txt", s.robots)
	mux.HandleFunc("GET /sitemap.xml", s.sitemap)
	return logRequests(securityHeaders(mux))
}

// The same page serves the sender and the recipient; the script reads the
// path and the fragment. A recipient's page is never indexed.
func (s *server) page(w http.ResponseWriter, r *http.Request) {
	kind := "home"
	if id := r.PathValue("id"); id != "" {
		if !idRe.MatchString(id) {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("X-Robots-Tag", "noindex, nofollow")
		kind = "capsule"
		if strings.HasPrefix(r.URL.Path, "/r/") {
			kind = "receipt"
		}
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Vary", "Accept-Language")
	_, _ = w.Write(s.pages[kind+"."+pickLang(r)])
}

type createReq struct {
	CT         string `json:"ct"`
	Auth       string `json:"auth"`
	TTL        int    `json:"ttl"`
	Passphrase bool   `json:"passphrase"`
	Track      string `json:"track"` // hash of the sender's receipt key, optional
}

func (s *server) create(w http.ResponseWriter, r *http.Request) {
	if !s.limitWrite.allow(s.clientIP(r)) {
		jsonError(w, http.StatusTooManyRequests, "slow_down")
		return
	}
	var req createReq
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody)).Decode(&req); err != nil {
		jsonError(w, http.StatusBadRequest, "bad_request")
		return
	}
	switch {
	case !allowedTTL[req.TTL]:
		jsonError(w, http.StatusBadRequest, "bad_ttl")
		return
	case len(req.CT) < 40 || len(req.CT) > maxCiphertext || !ctRe.MatchString(req.CT):
		jsonError(w, http.StatusBadRequest, "bad_ciphertext")
		return
	case !authRe.MatchString(req.Auth):
		jsonError(w, http.StatusBadRequest, "bad_auth")
		return
	case req.Track != "" && !authRe.MatchString(req.Track):
		jsonError(w, http.StatusBadRequest, "bad_track")
		return
	}
	c := Capsule{CT: req.CT, Auth: req.Auth, Passphrase: req.Passphrase, Created: time.Now().Unix(), Track: req.Track}
	for range 3 {
		id := newID()
		err := s.store.Create(r.Context(), id, c, time.Duration(req.TTL)*time.Second)
		if errors.Is(err, errCollision) {
			continue
		}
		if err != nil {
			slog.Error("create", "err", err)
			jsonError(w, http.StatusServiceUnavailable, "unavailable")
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"id": id, "expires": c.Created + int64(req.TTL)})
		return
	}
	jsonError(w, http.StatusServiceUnavailable, "unavailable")
}

// The receipt key travels in the body, never in a URL: it is the sender's
// proof. Its hash, stored at creation, is all the server keeps of it.
func (s *server) receipt(w http.ResponseWriter, r *http.Request) {
	if !s.limitOpen.allow(s.clientIP(r)) {
		jsonError(w, http.StatusTooManyRequests, "slow_down")
		return
	}
	id := r.PathValue("id")
	var req struct {
		Key string `json:"key"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req); err != nil ||
		!idRe.MatchString(id) || !authRe.MatchString(req.Key) {
		jsonError(w, http.StatusBadRequest, "bad_request")
		return
	}
	raw, err := base64.RawURLEncoding.DecodeString(req.Key)
	if err != nil {
		jsonError(w, http.StatusBadRequest, "bad_request")
		return
	}
	m, err := s.store.Receipt(r.Context(), id, trackOf(raw))
	if err != nil {
		slog.Error("receipt", "err", err)
		jsonError(w, http.StatusServiceUnavailable, "unavailable")
		return
	}
	writeJSON(w, http.StatusOK, m)
}

// trackOf is what the browser sends at creation for its receipt key.
func trackOf(key []byte) string {
	sum := sha256.Sum256(append([]byte("capsule-track-v1"), key...))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func (s *server) peek(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !idRe.MatchString(id) {
		jsonError(w, http.StatusNotFound, "gone")
		return
	}
	m, err := s.store.Peek(r.Context(), id)
	if err != nil {
		slog.Error("peek", "err", err)
		jsonError(w, http.StatusServiceUnavailable, "unavailable")
		return
	}
	// Anyone holding the link may see whether it is still sealed, not when
	// it was opened: that is for the sender's receipt.
	m.Opened = 0
	writeJSON(w, http.StatusOK, m)
}

// POST, never GET: link previews and scanners fetch links with GET, and
// must not be able to burn a capsule before its recipient sees it.
func (s *server) open(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !s.limitOpen.allow(s.clientIP(r)) {
		jsonError(w, http.StatusTooManyRequests, "slow_down")
		return
	}
	var req struct {
		Auth string `json:"auth"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&req); err != nil ||
		!idRe.MatchString(id) || !authRe.MatchString(req.Auth) {
		jsonError(w, http.StatusBadRequest, "bad_request")
		return
	}
	ct, remaining, err := s.store.Open(r.Context(), id, req.Auth, time.Now().Unix())
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, map[string]string{"ct": ct})
	case errors.Is(err, ErrWrongAuth):
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "wrong_passphrase", "remaining": remaining})
	case errors.Is(err, ErrBurned):
		jsonError(w, http.StatusGone, "burned")
	case errors.Is(err, ErrNotFound):
		jsonError(w, http.StatusGone, "gone")
	default:
		slog.Error("open", "err", err)
		jsonError(w, http.StatusServiceUnavailable, "unavailable")
	}
}

func (s *server) health(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := s.store.Ping(ctx); err != nil {
		jsonError(w, http.StatusServiceUnavailable, "store_down")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// 128 random bits: an id cannot be guessed, and knowing one still does not
// open anything without the key in the fragment.
func newID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

// The client address only ever feeds the rate limiter, in memory. It is
// never logged or stored.
func (s *server) clientIP(r *http.Request) string {
	if s.trustProxy {
		if ip := r.Header.Get("X-Real-Ip"); ip != "" {
			return ip
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func jsonError(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code})
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; "+
			"img-src 'self' data:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()")
		h.Set("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
		next.ServeHTTP(w, r)
	})
}

func cacheAssets(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Versioned links (?v=hash) can be kept for good; anything else is
		// revalidated each time.
		if r.URL.Query().Has("v") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		next.ServeHTTP(w, r)
	})
}

// Logs carry the route pattern, never the path: the path holds a capsule id.
// No address, no user agent.
type statusWriter struct {
	http.ResponseWriter
	status int
}

func (s *statusWriter) WriteHeader(code int) { s.status = code; s.ResponseWriter.WriteHeader(code) }

func logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(sw, r)
		if r.URL.Path == "/healthz" || len(r.URL.Path) > 7 && r.URL.Path[:8] == "/assets/" {
			return
		}
		slog.Info("request", "route", r.Pattern, "status", sw.status, "ms", strconv.FormatInt(time.Since(start).Milliseconds(), 10))
	})
}
