package main

import (
	"context"
	"crypto/subtle"
	"sync"
	"time"
)

// MemStore behaves like RedisStore, in memory. It serves the tests, and a
// single instance run without Redis (STORE=memory).
type MemStore struct {
	mu        sync.Mutex
	caps      map[string]*memCap
	tombs     map[string]memTomb
	rcpts     map[string]memRcpt
	tombstone time.Duration
	maxFails  int
	now       func() time.Time
}

type memCap struct {
	Capsule
	fails   int
	expires time.Time
}

type memRcpt struct {
	track string
	until time.Time
}

type memTomb struct {
	state State
	at    int64
	until time.Time
}

func NewMemStore(tombstone time.Duration, maxFails int) *MemStore {
	return &MemStore{caps: map[string]*memCap{}, tombs: map[string]memTomb{}, rcpts: map[string]memRcpt{},
		tombstone: tombstone, maxFails: maxFails, now: time.Now}
}

func (m *MemStore) sweep() {
	now := m.now()
	for id, c := range m.caps {
		if !now.Before(c.expires) {
			delete(m.caps, id)
		}
	}
	for id, t := range m.tombs {
		if !now.Before(t.until) {
			delete(m.tombs, id)
		}
	}
	for id, r := range m.rcpts {
		if !now.Before(r.until) {
			delete(m.rcpts, id)
		}
	}
}

func (m *MemStore) Create(_ context.Context, id string, c Capsule, ttl time.Duration) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.sweep()
	if _, ok := m.caps[id]; ok {
		return errCollision
	}
	m.caps[id] = &memCap{Capsule: c, expires: m.now().Add(ttl)}
	if c.Track != "" {
		m.rcpts[id] = memRcpt{track: c.Track, until: m.now().Add(ttl + m.tombstone)}
	}
	return nil
}

func (m *MemStore) Receipt(ctx context.Context, id, track string) (Meta, error) {
	m.mu.Lock()
	m.sweep()
	r, ok := m.rcpts[id]
	m.mu.Unlock()
	if !ok || subtle.ConstantTimeCompare([]byte(r.track), []byte(track)) != 1 {
		return Meta{State: StateGone}, nil
	}
	meta, err := m.Peek(ctx, id)
	if err == nil && meta.State == StateGone {
		meta.State = StateExpired
	}
	return meta, err
}

func (m *MemStore) Peek(_ context.Context, id string) (Meta, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.sweep()
	if c, ok := m.caps[id]; ok {
		return Meta{State: StateSealed, Passphrase: c.Passphrase, Created: c.Created, Expires: c.expires.Unix()}, nil
	}
	if t, ok := m.tombs[id]; ok {
		return Meta{State: t.state, Opened: t.at}, nil
	}
	return Meta{State: StateGone}, nil
}

func (m *MemStore) Open(_ context.Context, id, auth string, now int64) (string, int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.sweep()
	c, ok := m.caps[id]
	if !ok {
		return "", 0, ErrNotFound
	}
	if subtle.ConstantTimeCompare([]byte(c.Auth), []byte(auth)) != 1 {
		c.fails++
		if c.fails >= m.maxFails {
			delete(m.caps, id)
			m.tombs[id] = memTomb{state: StateBurned, at: now, until: m.now().Add(m.tombstone)}
			return "", 0, ErrBurned
		}
		return "", m.maxFails - c.fails, ErrWrongAuth
	}
	delete(m.caps, id)
	m.tombs[id] = memTomb{state: StateOpened, at: now, until: m.now().Add(m.tombstone)}
	return c.CT, 0, nil
}

func (m *MemStore) Ping(context.Context) error { return nil }
