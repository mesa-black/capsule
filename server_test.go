package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
)

const (
	goodCT   = "AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
	goodAuth = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	badAuth  = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
)

// stores runs each test against the memory store, and against Redis when
// REDIS_URL is set (the CI and the dev script set it).
func stores(t *testing.T) map[string]Store {
	t.Helper()
	out := map[string]Store{"memory": NewMemStore(tombstoneTTL, maxFails)}
	if u := os.Getenv("REDIS_URL"); u != "" {
		opt, err := redis.ParseURL(u)
		if err != nil {
			t.Fatal(err)
		}
		rdb := redis.NewClient(opt)
		if err := rdb.Ping(context.Background()).Err(); err != nil {
			t.Fatalf("REDIS_URL set but Redis unreachable: %v", err)
		}
		out["redis"] = &RedisStore{rdb: rdb, tombstone: tombstoneTTL, maxFails: maxFails}
	}
	return out
}

func do(t *testing.T, h http.Handler, method, path, body string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.RemoteAddr = "192.0.2.1:1234"
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var m map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &m)
	return rec, m
}

func create(t *testing.T, h http.Handler, passphrase bool) string {
	t.Helper()
	body, _ := json.Marshal(createReq{CT: goodCT, Auth: goodAuth, TTL: 3600, Passphrase: passphrase})
	rec, m := do(t, h, "POST", "/api/capsules", string(body))
	if rec.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", rec.Code, rec.Body)
	}
	return m["id"].(string)
}

func TestOpensExactlyOnce(t *testing.T) {
	for name, st := range stores(t) {
		t.Run(name, func(t *testing.T) {
			h := newServer(st, false)
			id := create(t, h, false)

			_, meta := do(t, h, "GET", "/api/capsules/"+id, "")
			if meta["state"] != "sealed" {
				t.Fatalf("before opening: %v", meta)
			}
			rec, m := do(t, h, "POST", "/api/capsules/"+id+"/open", `{"auth":"`+goodAuth+`"}`)
			if rec.Code != 200 || m["ct"] != goodCT {
				t.Fatalf("first open: %d %v", rec.Code, m)
			}
			rec, m = do(t, h, "POST", "/api/capsules/"+id+"/open", `{"auth":"`+goodAuth+`"}`)
			if rec.Code != http.StatusGone || m["ct"] != nil {
				t.Fatalf("second open must find nothing: %d %v", rec.Code, m)
			}
			_, meta = do(t, h, "GET", "/api/capsules/"+id, "")
			if meta["state"] != "opened" || meta["opened"] != nil {
				t.Fatalf("public state after opening, without its time: %v", meta)
			}
		})
	}
}

func TestConcurrentOpenersOnlyOneWins(t *testing.T) {
	for name, st := range stores(t) {
		t.Run(name, func(t *testing.T) {
			h := newServer(st, false)
			id := create(t, h, false)
			var wg sync.WaitGroup
			var mu sync.Mutex
			wins := 0
			for range 20 {
				wg.Add(1)
				go func() {
					defer wg.Done()
					req := httptest.NewRequest("POST", "/api/capsules/"+id+"/open", strings.NewReader(`{"auth":"`+goodAuth+`"}`))
					rec := httptest.NewRecorder()
					h.ServeHTTP(rec, req)
					if rec.Code == 200 {
						mu.Lock()
						wins++
						mu.Unlock()
					}
				}()
			}
			wg.Wait()
			if wins != 1 {
				t.Fatalf("%d openers received the capsule, want exactly 1", wins)
			}
		})
	}
}

func TestWrongPassphraseCountsThenBurns(t *testing.T) {
	for name, st := range stores(t) {
		t.Run(name, func(t *testing.T) {
			h := newServer(st, false)
			id := create(t, h, true)
			for want := maxFails - 1; want > 0; want-- {
				rec, m := do(t, h, "POST", "/api/capsules/"+id+"/open", `{"auth":"`+badAuth+`"}`)
				if rec.Code != http.StatusForbidden || int(m["remaining"].(float64)) != want {
					t.Fatalf("wrong passphrase: %d %v, want %d remaining", rec.Code, m, want)
				}
			}
			rec, m := do(t, h, "POST", "/api/capsules/"+id+"/open", `{"auth":"`+badAuth+`"}`)
			if rec.Code != http.StatusGone || m["error"] != "burned" {
				t.Fatalf("last wrong passphrase must burn: %d %v", rec.Code, m)
			}
			rec, _ = do(t, h, "POST", "/api/capsules/"+id+"/open", `{"auth":"`+goodAuth+`"}`)
			if rec.Code != http.StatusGone {
				t.Fatalf("a burned capsule must stay closed, even to the right key: %d", rec.Code)
			}
			_, meta := do(t, h, "GET", "/api/capsules/"+id, "")
			if meta["state"] != "burned" {
				t.Fatalf("state after burning: %v", meta)
			}
		})
	}
}

func TestPeekNeverConsumes(t *testing.T) {
	h := newServer(NewMemStore(tombstoneTTL, maxFails), false)
	id := create(t, h, false)
	for range 5 {
		do(t, h, "GET", "/api/capsules/"+id, "")
		do(t, h, "GET", "/c/"+id, "") // a link preview fetching the page
	}
	rec, _ := do(t, h, "POST", "/api/capsules/"+id+"/open", `{"auth":"`+goodAuth+`"}`)
	if rec.Code != 200 {
		t.Fatalf("GETs must not consume the capsule: %d", rec.Code)
	}
}

// A receipt key, its hash as the browser sends it at creation.
var (
	trackKey  = "dGhpcyBpcyBhIHJlY2VpcHQga2V5IGZvciB0ZXN0cyE"
	wrongKey  = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
	trackHash = func() string {
		raw, _ := base64.RawURLEncoding.DecodeString(trackKey)
		return trackOf(raw)
	}()
)

func createTracked(t *testing.T, h http.Handler) string {
	t.Helper()
	body, _ := json.Marshal(createReq{CT: goodCT, Auth: goodAuth, TTL: 3600, Track: trackHash})
	rec, m := do(t, h, "POST", "/api/capsules", string(body))
	if rec.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", rec.Code, rec.Body)
	}
	return m["id"].(string)
}

func TestReceiptOnlyForItsKey(t *testing.T) {
	for name, st := range stores(t) {
		t.Run(name, func(t *testing.T) {
			h := newServer(st, false)
			id := createTracked(t, h)
			receipt := func(key string) map[string]any {
				rec, m := do(t, h, "POST", "/api/capsules/"+id+"/receipt", `{"key":"`+key+`"}`)
				if rec.Code != 200 {
					t.Fatalf("receipt: %d %v", rec.Code, m)
				}
				return m
			}
			if m := receipt(trackKey); m["state"] != "sealed" || m["expires"] == nil {
				t.Fatalf("receipt before opening: %v", m)
			}
			if m := receipt(wrongKey); m["state"] != "gone" {
				t.Fatalf("a wrong receipt key must learn nothing: %v", m)
			}
			// The open proof is not a receipt key, and the reverse.
			if m := receipt(goodAuth); m["state"] != "gone" {
				t.Fatalf("the open proof read the receipt: %v", m)
			}
			do(t, h, "POST", "/api/capsules/"+id+"/open", `{"auth":"`+goodAuth+`"}`)
			if m := receipt(trackKey); m["state"] != "opened" || m["opened"] == nil {
				t.Fatalf("receipt after opening: %v", m)
			}
			if m := receipt(wrongKey); m["state"] != "gone" || m["opened"] != nil {
				t.Fatalf("a wrong key learnt the opening: %v", m)
			}
		})
	}
}

func TestReceiptSaysExpired(t *testing.T) {
	st := NewMemStore(tombstoneTTL, maxFails)
	now := time.Now()
	st.now = func() time.Time { return now }
	h := newServer(st, false)
	id := createTracked(t, h)
	now = now.Add(time.Hour + time.Second)
	_, m := do(t, h, "POST", "/api/capsules/"+id+"/receipt", `{"key":"`+trackKey+`"}`)
	if m["state"] != "expired" {
		t.Fatalf("receipt of an unopened, expired capsule: %v", m)
	}
	// A week after it could last have been opened, nothing is left.
	now = now.Add(tombstoneTTL)
	_, m = do(t, h, "POST", "/api/capsules/"+id+"/receipt", `{"key":"`+trackKey+`"}`)
	if m["state"] != "gone" {
		t.Fatalf("receipt kept too long: %v", m)
	}
}

func TestExpiry(t *testing.T) {
	st := NewMemStore(tombstoneTTL, maxFails)
	now := time.Now()
	st.now = func() time.Time { return now }
	h := newServer(st, false)
	id := create(t, h, false)
	now = now.Add(time.Hour + time.Second)
	rec, _ := do(t, h, "POST", "/api/capsules/"+id+"/open", `{"auth":"`+goodAuth+`"}`)
	if rec.Code != http.StatusGone {
		t.Fatalf("expired capsule opened: %d", rec.Code)
	}
	_, meta := do(t, h, "GET", "/api/capsules/"+id, "")
	if meta["state"] != "gone" {
		t.Fatalf("expired capsule state: %v", meta)
	}
}

func TestRejectsBadInput(t *testing.T) {
	h := newServer(NewMemStore(tombstoneTTL, maxFails), false)
	cases := map[string]string{
		"ttl not offered":  `{"ct":"` + goodCT + `","auth":"` + goodAuth + `","ttl":5}`,
		"ct too short":     `{"ct":"abc","auth":"` + goodAuth + `","ttl":3600}`,
		"ct not base64url": `{"ct":"` + strings.Repeat("+", 60) + `","auth":"` + goodAuth + `","ttl":3600}`,
		"ct too long":      `{"ct":"` + strings.Repeat("A", maxCiphertext+1) + `","auth":"` + goodAuth + `","ttl":3600}`,
		"auth malformed":   `{"ct":"` + goodCT + `","auth":"short","ttl":3600}`,
		"not json":         `ct=1`,
	}
	for name, body := range cases {
		rec, _ := do(t, h, "POST", "/api/capsules", body)
		if rec.Code != http.StatusBadRequest {
			t.Errorf("%s: got %d, want 400", name, rec.Code)
		}
	}
	if rec, _ := do(t, h, "GET", "/c/not-an-id", ""); rec.Code != 404 {
		t.Errorf("bad id page: %d", rec.Code)
	}
}

func TestHeadersAndPages(t *testing.T) {
	h := newServer(NewMemStore(tombstoneTTL, maxFails), false)
	rec, _ := do(t, h, "GET", "/", "")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "<title>") {
		t.Fatalf("home: %d", rec.Code)
	}
	csp := rec.Header().Get("Content-Security-Policy")
	for _, want := range []string{"default-src 'none'", "script-src 'self'", "frame-ancestors 'none'"} {
		if !strings.Contains(csp, want) {
			t.Errorf("CSP lacks %q: %s", want, csp)
		}
	}
	if rec.Header().Get("Referrer-Policy") != "no-referrer" {
		t.Error("Referrer-Policy must be no-referrer: a capsule page must not leak its path")
	}
	rec, _ = do(t, h, "GET", "/c/AAAAAAAAAAAAAAAAAAAAAA", "")
	if rec.Code != 200 || !strings.Contains(rec.Header().Get("X-Robots-Tag"), "noindex") {
		t.Fatalf("capsule page: %d %v", rec.Code, rec.Header())
	}
	if rec, _ := do(t, h, "GET", "/assets/app.js", ""); rec.Code != 200 {
		t.Fatalf("assets: %d", rec.Code)
	}
	// The page links versioned assets, so a deploy can never serve a new
	// page with a cached old script.
	home, _ := do(t, h, "GET", "/", "")
	for _, name := range []string{"app.js", "app.css"} {
		if !strings.Contains(home.Body.String(), "/assets/"+name+"?v=") {
			t.Errorf("%s is not versioned in the page", name)
		}
	}
}

func TestLogsHoldNoIdNorAddress(t *testing.T) {
	var buf bytes.Buffer
	old := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&buf, nil)))
	defer slog.SetDefault(old)

	h := newServer(NewMemStore(tombstoneTTL, maxFails), false)
	id := create(t, h, false)
	do(t, h, "GET", "/c/"+id, "")
	do(t, h, "POST", "/api/capsules/"+id+"/open", `{"auth":"`+goodAuth+`"}`)
	logs := buf.String()
	for _, leak := range []string{id, "192.0.2.1", goodCT, goodAuth} {
		if strings.Contains(logs, leak) {
			t.Errorf("logs contain %q:\n%s", leak, logs)
		}
	}
	if !strings.Contains(logs, `"route":"POST /api/capsules/{id}/open"`) {
		t.Errorf("logs should name the route pattern:\n%s", logs)
	}
}

func TestRateLimit(t *testing.T) {
	l := newLimiter(3, time.Minute)
	for i := range 3 {
		if !l.allow("a") {
			t.Fatalf("call %d refused", i)
		}
	}
	if l.allow("a") {
		t.Fatal("fourth call allowed")
	}
	if !l.allow("b") {
		t.Fatal("another client refused")
	}
}

// A pasted link shows a preview built from the page alone: it must speak the
// reader's language, say what kind of link it is, and say nothing more.
func TestLinkPreviews(t *testing.T) {
	h := newServer(NewMemStore(tombstoneTTL, maxFails), false)
	get := func(path, lang string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("GET", path, nil)
		if lang != "" {
			req.Header.Set("Accept-Language", lang)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}
	cases := []struct{ path, lang, want, image string }{
		{"/", "", `<html lang="en">`, "og-home.jpg?v="},
		{"/", "fr-FR,fr;q=0.9,en;q=0.8", "Sans appli. Sans compte. Une lecture.", "og-home.jpg?v="},
		{"/?lang=es", "fr", `<html lang="es">`, "og-home.jpg?v="},
		{"/c/AAAAAAAAAAAAAAAAAAAAAA", "fr", "Une capsule scellée pour vous", "og-sealed.jpg?v="},
		{"/c/AAAAAAAAAAAAAAAAAAAAAA", "de-DE,es;q=0.5", "Una cápsula sellada para ti", "og-sealed.jpg?v="},
		{"/r/AAAAAAAAAAAAAAAAAAAAAA", "en", "Your capsule&#39;s tracking link", "og-home.jpg?v="},
	}
	for _, c := range cases {
		rec := get(c.path, c.lang)
		body := rec.Body.String()
		if !strings.Contains(body, c.want) || !strings.Contains(body, c.image) {
			t.Errorf("%s (%s): want %q and %q", c.path, c.lang, c.want, c.image)
		}
		if rec.Header().Get("Vary") != "Accept-Language" {
			t.Errorf("%s: no Vary: Accept-Language", c.path)
		}
		if strings.Contains(body, "AAAAAAAAAAAAAAAAAAAAAA") {
			t.Errorf("%s: the page names the capsule", c.path)
		}
		isHome := c.path == "/" || strings.HasPrefix(c.path, "/?")
		if isHome != strings.Contains(body, `rel="canonical"`) || isHome == strings.Contains(body, `name="robots" content="noindex`) {
			t.Errorf("%s: only the home page is meant to be found", c.path)
		}
	}
	if !strings.Contains(get("/", "").Body.String(), `"@type":"WebApplication"`) {
		t.Error("the home page lacks its structured data")
	}
	if r := get("/robots.txt", "").Body.String(); !strings.Contains(r, "Disallow: /c/") || !strings.Contains(r, "Sitemap: ") {
		t.Errorf("robots.txt: %s", r)
	}
	if r := get("/sitemap.xml", ""); r.Code != 200 || !strings.Contains(r.Body.String(), `hreflang="fr"`) {
		t.Errorf("sitemap: %d", r.Code)
	}
	for _, a := range []string{"og-home.jpg", "og-sealed.jpg", "apple-touch-icon.png"} {
		if r := get("/assets/"+a, ""); r.Code != 200 {
			t.Errorf("%s: %d", a, r.Code)
		}
	}
}
