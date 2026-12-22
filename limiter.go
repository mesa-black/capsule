package main

import (
	"sync"
	"time"
)

// limiter allows n events per window and per key, in memory. Keys are client
// addresses; they are dropped as soon as their window is over.
type limiter struct {
	mu     sync.Mutex
	n      int
	window time.Duration
	seen   map[string]*bucket
	last   time.Time
}

type bucket struct {
	count int
	start time.Time
}

func newLimiter(n int, window time.Duration) *limiter {
	return &limiter{n: n, window: window, seen: map[string]*bucket{}}
}

func (l *limiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if now.Sub(l.last) > l.window {
		for k, b := range l.seen {
			if now.Sub(b.start) > l.window {
				delete(l.seen, k)
			}
		}
		l.last = now
	}
	b, ok := l.seen[key]
	if !ok || now.Sub(b.start) > l.window {
		l.seen[key] = &bucket{count: 1, start: now}
		return true
	}
	if b.count >= l.n {
		return false
	}
	b.count++
	return true
}
