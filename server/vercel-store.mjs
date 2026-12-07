// Vercel Blob (private store) adapter for the Militia Studio API core.
// Vercel Blob is object storage, not a database, and the free Hobby plan allows only 2,000 "advanced" operations (put/list/copy)
// and 10,000 "simple" operations (reads that miss the CDN cache) per month — and blocks the store for 30 days when exceeded.
// So this adapter is deliberately frugal:
//  * rate-limit counters live in memory (never written to Blob),
//  * GET requests may read through a short per-instance cache (writes always read fresh and write through),
//  * prefix lists are cached briefly and invalidated by local writes,
//  * immutable media parts are read with the CDN cache on.
import * as realBlob from '@vercel/blob';

const enc = k => k.replace(/[^A-Za-z0-9_.\/-]/g, c => '~' + c.charCodeAt(0).toString(16).padStart(2, '0'));
const dec = p => p.replace(/~([0-9a-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const MEM = new Map();        // path -> { v: string|null, exp }
const LISTS = new Map();      // `${store}|${prefix}` -> { keys, exp }
const RL = new Map();         // rate-limit counters
export const stats = { get: 0, list: 0, put: 0, del: 0, hit: 0 };

// ttl per store/key prefix in ms for GET-request read cache (0 = never serve from memory)
const TTL = {
  'ms-users': k => (k.startsWith('u/') ? 5000 : 15000),
  'ms-posts': () => 5000, 'ms-stories': () => 5000,
  'ms-dm': k => (k.startsWith('c/') ? 2000 : 0),
  'ms-media': k => (k.startsWith('m/') ? 30000 : 0),
  'ms-projects': () => 0, 'ms-meta': () => 60000,
};
const LIST_TTL = { 'ms-users': 20000, 'ms-posts': 5000, 'ms-stories': 5000, 'ms-dm': 0, 'ms-media': 0, 'ms-projects': 0, 'ms-meta': 0 };

class VStore {
  constructor(client, name, useCache) { this.c = client; this.name = name; this.useCache = useCache; }
  path(key) { return this.name + '/' + enc(key); }
  async get(key, opts = {}) {
    const type = opts.type || 'text', path = this.path(key), binary = type === 'arrayBuffer';
    const ttl = (TTL[this.name] || (() => 0))(key);
    if (!binary && this.useCache && ttl) { const h = MEM.get(path); if (h && h.exp > Date.now()) { stats.hit++; return conv(h.v, type); } }
    stats.get++;
    const r = await this.c.get(path, { access: 'private', useCache: binary });
    if (!r || r.statusCode !== 200) { if (!binary && ttl) MEM.set(path, { v: null, exp: Date.now() + ttl }); return null; }
    if (binary) return await new Response(r.stream).arrayBuffer();
    const text = await new Response(r.stream).text();
    if (ttl) MEM.set(path, { v: text, exp: Date.now() + ttl });
    return conv(text, type);
  }
  async set(key, val, opts = {}) {
    const path = this.path(key), isStr = typeof val === 'string';
    const body = isStr ? val : Buffer.from(val instanceof ArrayBuffer ? new Uint8Array(val) : val);
    stats.put++;
    try { await this.c.put(path, body, { access: 'private', addRandomSuffix: false, allowOverwrite: !opts.onlyIfNew, contentType: isStr ? 'application/json' : 'application/octet-stream', cacheControlMaxAge: 60 }); }
    catch (e) { if (opts.onlyIfNew && /already exists/i.test(String(e && e.message))) return { modified: false }; throw e; }
    if (isStr) MEM.set(path, { v: val, exp: Date.now() + ((TTL[this.name] || (() => 0))(key) || 0) }); else MEM.delete(path);
    this.bust(); return { modified: true };
  }
  setJSON(key, v) { return this.set(key, JSON.stringify(v)); }
  async delete(key) { stats.del++; const path = this.path(key); MEM.delete(path); try { await this.c.del(path); } catch (e) { if (!/not.?found/i.test(String(e && (e.name + e.message)))) throw e; } this.bust(); }
  bust() { for (const k of LISTS.keys()) if (k.startsWith(this.name + '|')) LISTS.delete(k); }
  async list({ prefix = '' } = {}) {
    const lk = this.name + '|' + prefix, ttl = LIST_TTL[this.name] || 0;
    if (this.useCache && ttl) { const h = LISTS.get(lk); if (h && h.exp > Date.now()) { stats.hit++; return { blobs: h.keys.map(key => ({ key })) }; } }
    const keys = []; let cursor;
    for (let i = 0; i < 6; i++) {
      stats.list++;
      const r = await this.c.list({ prefix: this.name + '/' + enc(prefix), limit: 1000, cursor });
      for (const b of r.blobs) keys.push(dec(b.pathname.slice(this.name.length + 1)));
      if (!r.hasMore) break; cursor = r.cursor;
    }
    if (ttl) LISTS.set(lk, { keys, exp: Date.now() + ttl });
    return { blobs: keys.map(key => ({ key })) };
  }
}
const conv = (t, type) => (t == null ? null : type === 'json' ? JSON.parse(t) : t);

// in-memory store with the same surface (used for rate limits)
class MemStore {
  async get(k) { const e = RL.get(k); return e ? e.v : null; }
  async set(k, v) { RL.set(k, { v, t: Date.now() }); if (RL.size > 4000) { const old = Date.now() - 3600e3; for (const [kk, e] of RL) if (e.t < old) RL.delete(kk); } return { modified: true }; }
}
const mem = new MemStore();

export const vercelDb = (req, client = realBlob) => {
  const c = req.method === 'GET';        // only pure reads may use the short read cache
  const S = n => new VStore(client, n, c);
  return { users: S('ms-users'), posts: S('ms-posts'), media: S('ms-media'), stories: S('ms-stories'), dm: S('ms-dm'), proj: S('ms-projects'), meta: S('ms-meta'), rl: mem };
};
export const vercelIp = req => (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || req.headers.get('x-real-ip') || 'local';
