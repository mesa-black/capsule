package main

import (
	"context"
	"crypto/subtle"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"
)

// A capsule as the server sees it: a ciphertext it cannot read, and a proof
// of the key (a hash of it) that the opener must present. The key itself
// never reaches the server: it lives in the link's fragment.
type Capsule struct {
	CT         string // base64url: version, flags, salt, IV, AES-GCM ciphertext
	Auth       string // base64url SHA-256 of a label and the final key
	Passphrase bool
	Created    int64 // unix seconds
	// Track is the hash of the sender's receipt key (base64url, or empty):
	// whoever presents the key may read the receipt, nobody else.
	Track string
}

type State string

const (
	StateSealed State = "sealed" // waiting to be opened
	StateOpened State = "opened" // opened once, deleted
	StateBurned State = "burned" // deleted after too many wrong passphrases
	StateGone   State = "gone"   // never existed, or expired: indistinguishable on purpose
	// Only on a receipt, to its sender: nobody opened it in time.
	StateExpired State = "expired"
)

type Meta struct {
	State      State `json:"state"`
	Passphrase bool  `json:"passphrase,omitempty"`
	Created    int64 `json:"created,omitempty"`
	Expires    int64 `json:"expires,omitempty"`
	Opened     int64 `json:"opened,omitempty"`
}

var (
	ErrNotFound  = errors.New("capsule not found")
	ErrWrongAuth = errors.New("wrong key or passphrase")
	ErrBurned    = errors.New("capsule burned after too many failures")
)

type Store interface {
	Create(ctx context.Context, id string, c Capsule, ttl time.Duration) error
	Peek(ctx context.Context, id string) (Meta, error)
	// Open hands over the ciphertext and deletes the capsule in one step, if
	// auth matches. A wrong auth counts a failure; at maxFails the capsule is
	// deleted. remaining is the number of tries left after a failure.
	Open(ctx context.Context, id, auth string, now int64) (ct string, remaining int, err error)
	// Receipt tells the sender what became of a capsule, when track (the
	// hash of the receipt key) matches the one given at creation. Kept from
	// creation until a week after the capsule could last be opened.
	Receipt(ctx context.Context, id, track string) (Meta, error)
	Ping(ctx context.Context) error
}

// RedisStore keeps each capsule in a hash that expires on its own, and a
// tombstone after it is opened or burned (state and time only, for the
// sender's "opened" receipt). Run Redis without persistence: nothing is
// meant to reach a disk.
type RedisStore struct {
	rdb       *redis.Client
	tombstone time.Duration
	maxFails  int
}

func capKey(id string) string  { return "c:" + id }
func tombKey(id string) string { return "t:" + id }
func rcptKey(id string) string { return "r:" + id }

func (s *RedisStore) Create(ctx context.Context, id string, c Capsule, ttl time.Duration) error {
	ok, err := createScript.Run(ctx, s.rdb, []string{capKey(id), rcptKey(id)},
		c.CT, c.Auth, boolStr(c.Passphrase), c.Created, ttl.Milliseconds(),
		c.Track, (ttl + s.tombstone).Milliseconds()).Int()
	if err != nil {
		return err
	}
	if ok != 1 {
		return errCollision
	}
	return nil
}

var createScript = redis.NewScript(`
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
redis.call('HSET', KEYS[1], 'ct', ARGV[1], 'auth', ARGV[2], 'pp', ARGV[3], 'created', ARGV[4], 'fails', 0)
redis.call('PEXPIRE', KEYS[1], ARGV[5])
if ARGV[6] ~= '' then redis.call('SET', KEYS[2], ARGV[6], 'PX', ARGV[7]) end
return 1`)

func (s *RedisStore) Peek(ctx context.Context, id string) (Meta, error) {
	pipe := s.rdb.Pipeline()
	h := pipe.HMGet(ctx, capKey(id), "pp", "created")
	ttl := pipe.PTTL(ctx, capKey(id))
	t := pipe.Get(ctx, tombKey(id))
	if _, err := pipe.Exec(ctx); err != nil && !errors.Is(err, redis.Nil) {
		return Meta{}, err
	}
	v := h.Val()
	if len(v) == 2 && v[1] != nil {
		created, _ := strconv.ParseInt(v[1].(string), 10, 64)
		m := Meta{State: StateSealed, Passphrase: v[0] == "1", Created: created}
		if d := ttl.Val(); d > 0 {
			m.Expires = time.Now().Add(d).Unix()
		}
		return m, nil
	}
	if tomb, err := t.Result(); err == nil {
		state, at, _ := strings.Cut(tomb, ":")
		when, _ := strconv.ParseInt(at, 10, 64)
		switch State(state) {
		case StateOpened:
			return Meta{State: StateOpened, Opened: when}, nil
		case StateBurned:
			return Meta{State: StateBurned, Opened: when}, nil
		}
	}
	return Meta{State: StateGone}, nil
}

func (s *RedisStore) Receipt(ctx context.Context, id, track string) (Meta, error) {
	want, err := s.rdb.Get(ctx, rcptKey(id)).Result()
	if errors.Is(err, redis.Nil) {
		return Meta{State: StateGone}, nil
	}
	if err != nil {
		return Meta{}, err
	}
	if subtle.ConstantTimeCompare([]byte(want), []byte(track)) != 1 {
		return Meta{State: StateGone}, nil
	}
	m, err := s.Peek(ctx, id)
	if err == nil && m.State == StateGone {
		m.State = StateExpired
	}
	return m, err
}

// Check, count, hand over and delete in one atomic step: no two openers can
// both receive the ciphertext.
var openScript = redis.NewScript(`
local h = redis.call('HMGET', KEYS[1], 'ct', 'auth')
if not h[1] then return {0} end
if h[2] ~= ARGV[1] then
  local n = redis.call('HINCRBY', KEYS[1], 'fails', 1)
  if n >= tonumber(ARGV[3]) then
    redis.call('DEL', KEYS[1])
    redis.call('SET', KEYS[2], 'burned:' .. ARGV[2], 'PX', ARGV[4])
    return {-2}
  end
  return {-1, tonumber(ARGV[3]) - n}
end
redis.call('DEL', KEYS[1])
redis.call('SET', KEYS[2], 'opened:' .. ARGV[2], 'PX', ARGV[4])
return {1, h[1]}`)

func (s *RedisStore) Open(ctx context.Context, id, auth string, now int64) (string, int, error) {
	res, err := openScript.Run(ctx, s.rdb, []string{capKey(id), tombKey(id)},
		auth, now, s.maxFails, s.tombstone.Milliseconds()).Slice()
	if err != nil {
		return "", 0, err
	}
	switch res[0].(int64) {
	case 1:
		return res[1].(string), 0, nil
	case -1:
		return "", int(res[1].(int64)), ErrWrongAuth
	case -2:
		return "", 0, ErrBurned
	default:
		return "", 0, ErrNotFound
	}
}

func (s *RedisStore) Ping(ctx context.Context) error { return s.rdb.Ping(ctx).Err() }

func boolStr(b bool) string {
	if b {
		return "1"
	}
	return "0"
}
