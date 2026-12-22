// End-to-end check against a running server, with an independent
// implementation of the capsule format (so a bug in app.js cannot hide
// itself) and the real inspect() taken from app.js.
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE || 'http://localhost:8088';
const enc = new TextEncoder(), dec = new TextDecoder(), S = crypto.subtle;
const b64u = (b) => Buffer.from(b).toString('base64url'), unb64u = (s) => new Uint8Array(Buffer.from(s, 'base64url'));
const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
const sha = async (b) => new Uint8Array(await S.digest('SHA-256', b));
const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
async function fkey(k, pp) {
  if (!pp) return k;
  const salt = (await sha(cat(enc.encode('capsule-salt-v1'), k))).slice(0, 16);
  const base = await S.importKey('raw', enc.encode(pp.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  return sha(cat(k, new Uint8Array(await S.deriveBits({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, base, 256))));
}
const auth = async (fk) => b64u(await sha(cat(enc.encode('capsule-auth-v1'), fk)));
const trackOf = async (k) => b64u(await sha(cat(enc.encode('capsule-track-v1'), k)));
async function seal(msg, pp = '', ttl = 3600) {
  const k = rnd(32), iv = rnd(12), salt = pp ? (await sha(cat(enc.encode('capsule-salt-v1'), k))).slice(0, 16) : new Uint8Array();
  const hdr = cat(Uint8Array.of(1, pp ? 1 : 0), salt), fk = await fkey(k, pp);
  const ct = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv, additionalData: hdr }, await S.importKey('raw', fk, 'AES-GCM', false, ['encrypt']), enc.encode(msg)));
  const tk = rnd(32);
  const r = await post('/api/capsules', { ct: b64u(cat(hdr, iv, ct)), auth: await auth(fk), ttl, passphrase: !!pp, track: await trackOf(tk) });
  if (r.status !== 201) throw new Error('create ' + r.status);
  return { id: r.data.id, key: b64u(k), track: b64u(tk) };
}
async function open(id, key, pp = '') {
  const fk = await fkey(unb64u(key), pp), r = await post(`/api/capsules/${id}/open`, { auth: await auth(fk) });
  if (r.status !== 200) return r;
  const blob = unb64u(r.data.ct), h = 2 + (blob[1] & 1 ? 16 : 0);
  const pt = await S.decrypt({ name: 'AES-GCM', iv: blob.slice(h, h + 12), additionalData: blob.slice(0, h) }, await S.importKey('raw', fk, 'AES-GCM', false, ['decrypt']), blob.slice(h + 12));
  return { status: 200, text: dec.decode(pt) };
}
async function post(p, body) { const r = await fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, data: await r.json().catch(() => ({})) }; }
async function get(p) { const r = await fetch(BASE + p); return { status: r.status, data: await r.json().catch(() => ({})), headers: r.headers }; }

const js = readFileSync(new URL('../web/assets/app.js', import.meta.url), 'utf8');
const inspect = new Function(js.slice(js.indexOf('const HIDDEN'), js.indexOf("if (typeof module")) + 'return inspect;')();

let fails = 0;
const ok = (cond, what) => { console.log((cond ? '  ok   ' : '  FAIL ') + what); if (!cond) fails++; };

console.log('round trip');
let c = await seal('héllo, ñ, 🔑 and a new\nline');
ok((await get('/api/capsules/' + c.id)).data.state === 'sealed', 'sealed before opening');
let r = await open(c.id, c.key);
ok(r.status === 200 && r.text === 'héllo, ñ, 🔑 and a new\nline', 'opens and decrypts, Unicode intact');
ok((await open(c.id, c.key)).status === 410, 'second opening finds nothing');
ok((await get('/api/capsules/' + c.id)).data.state === 'opened', 'sender sees "opened"');

console.log('receipt');
c = await seal('for the receipt');
let rc = await post(`/api/capsules/${c.id}/receipt`, { key: c.track });
ok(rc.status === 200 && rc.data.state === 'sealed', 'the tracking key reads "sealed"');
ok((await post(`/api/capsules/${c.id}/receipt`, { key: b64u(rnd(32)) })).data.state === 'gone', 'another key learns nothing');
ok((await post(`/api/capsules/${c.id}/receipt`, { key: c.key })).data.state === 'gone', 'the link key is no tracking key');
await open(c.id, c.key);
rc = await post(`/api/capsules/${c.id}/receipt`, { key: c.track });
ok(rc.data.state === 'opened' && rc.data.opened > 0, 'after opening, the receipt says when');
ok(!('opened' in (await get('/api/capsules/' + c.id)).data), 'the public state does not say when');

console.log('passphrase');
c = await seal('pp secret', 'correct horse');
r = await open(c.id, c.key, 'wrong');
ok(r.status === 403 && r.data.remaining === 4, 'wrong passphrase refused, 4 tries left');
r = await open(c.id, c.key, 'correct horse');
ok(r.status === 200 && r.text === 'pp secret', 'right passphrase opens');

console.log('altered link');
c = await seal('x');
r = await open(c.id, b64u(rnd(32)));
ok(r.status === 403, 'a different key is refused without revealing anything');
ok((await get('/api/capsules/' + c.id)).data.state === 'sealed', 'and the capsule is still there for the real key');

console.log('the server never sees the message');
c = await seal('CANARY-7f3a91');
const peek = JSON.stringify((await get('/api/capsules/' + c.id)).data);
ok(!peek.includes('CANARY'), 'metadata holds no plaintext');

console.log('hostile content (inspect from app.js)');
let i = inspect('<img src=x onerror=alert(1)><script>alert(2)</script>');
ok(i.text === '<img src=x onerror=alert(1)><script>alert(2)</script>' && !i.hidden, 'HTML is kept as plain text (rendered with textContent)');
i = inspect('invoice\u202Egpj.exe');
ok(i.hidden && i.text.includes('⟦U+202E⟧'), 'right-to-left override made visible');
i = inspect('pass\u200Bword');
ok(i.hidden && i.text === 'pass⟦U+200B⟧word', 'zero-width space made visible');
ok(inspect('log in at https://bank.example.com/verify').link, 'web address flagged');
ok(inspect('go to paypal-secure.com now').link, 'bare domain flagged');
ok(!inspect('Wi-Fi: Penthouse-42 / m00nlight').link, 'no false alarm on a plain password');

console.log('headers');
const h = (await get('/')).headers;
ok(h.get('content-security-policy')?.includes("script-src 'self'"), 'CSP blocks inline and foreign scripts');
ok(h.get('referrer-policy') === 'no-referrer', 'no referrer');

if (process.env.MAKE_DEMO) {
  const demo = await seal('<img src=x onerror=alert("XSS")><script>alert("XSS")</script>\nfacture\u202Efdp.exe\nLog in at https://bank-secure-login.example/verify');
  console.log('\nDEMO ' + BASE.replace('http://capsule-app:8080', 'http://localhost:8088') + '/c/' + demo.id + '#' + demo.key);
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
