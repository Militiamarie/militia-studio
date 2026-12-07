// MILITIA STUDIO — Phase 4 backend core (host-agnostic). Wrapped by a Netlify Function (netlify/functions/api.mjs, Netlify Blobs)
// and a Vercel Function (api/[...path].mjs, Vercel Blob). No external DB, no paid services.
// Accounts (scrypt), signed httpOnly session cookie, posts/likes/comments, stories (24h), follows, DMs,
// chunked media uploads, Studio projects. All input is length-limited + sanitized; per-IP/per-user rate limits.
import { scrypt as _scrypt, randomBytes, timingSafeEqual, createHmac } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(_scrypt);

// Storage contract (see server/netlify-store.mjs, server/vercel-store.mjs): db(req) -> { users, posts, media, stories, dm, proj, meta, rl? }
// each store: get(key,{type}) · set(key,val,{onlyIfNew}) -> {modified} · setJSON · delete · list({prefix}) -> {blobs:[{key}]}

const MB = 1024 * 1024;
const LIMITS = { chunk: 4 * MB, image: 1.5 * MB, audio: 30 * MB, storyAudio: 3 * MB, project: 120 * MB, caption: 500, bio: 300, comment: 300, dm: 1000, name: 40 };
const SESSION_DAYS = 30, STORY_MS = 24 * 3600 * 1000;

/* ---------------- helpers ---------------- */
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const err = (status, msg) => json({ error: msg }, status);
class HttpError extends Error { constructor(s, m) { super(m); this.status = s; } }
const fail = (s, m) => { throw new HttpError(s, m); };
// strip control chars / bidi overrides, collapse whitespace runs, cap length (output is always HTML-escaped client side too)
const clean = (v, max, multiline) => { let s = String(v == null ? '' : v).normalize('NFC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, ''); s = multiline ? s.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' '); return s.trim().slice(0, max); };
const USER_RE = /^[a-z0-9_.]{3,20}$/;
const newId = () => { const t = (9e12 - Date.now()).toString(36).padStart(9, '0'); return t + randomBytes(5).toString('hex'); }; // sorts newest-first

async function secret(d) {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  let s = await d.meta.get('session-secret');
  if (!s) { const n = randomBytes(48).toString('hex'); await d.meta.set('session-secret', n, { onlyIfNew: true }); s = await d.meta.get('session-secret'); }
  return s;
}
const sign = (sec, data) => createHmac('sha256', sec).update(data).digest('base64url');
async function makeSession(d, uid, ver) { const exp = Date.now() + SESSION_DAYS * 864e5, body = `${uid}.${exp}.${ver || 0}`; return `${body}.${sign(await secret(d), body)}`; }
const cookie = (req, v, maxAge) => { const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : ''; return `ms_sess=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`; };
async function currentUser(req, d) {
  const m = /(?:^|;\s*)ms_sess=([^;]+)/.exec(req.headers.get('cookie') || ''); if (!m) return null;
  const parts = m[1].split('.'); if (parts.length !== 4) return null;
  const [uid, exp, ver, sig] = parts, good = sign(await secret(d), `${uid}.${exp}.${ver}`);
  const a = Buffer.from(sig), b = Buffer.from(good); if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (+exp < Date.now()) return null;
  const u = await d.users.get('u/' + uid, { type: 'json' }); if (!u || String(u.sessVer || 0) !== ver) return null; return u;
}
async function hashPw(pw, salt) { salt = salt || randomBytes(16).toString('hex'); const h = await scrypt(pw.normalize('NFKC'), salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * MB }); return { salt, hash: h.toString('hex') }; }
async function checkPw(pw, u) { const { hash } = await hashPw(pw, u.salt); const a = Buffer.from(hash, 'hex'), b = Buffer.from(u.hash, 'hex'); return a.length === b.length && timingSafeEqual(a, b); }

// fixed-window rate limit. Netlify: stored in Blobs (shared across instances). Vercel: d.rl is an in-memory counter
// (per warm instance) because Vercel Blob's Hobby quota is only 2,000 writes/month — counters would burn it.
async function limit(d, name, who, max, windowSec) {
  const st = d.rl || d.meta, w = Math.floor(Date.now() / (windowSec * 1000)), key = `rl/${name}/${who}/${w}`;
  const n = (+(await st.get(key)) || 0) + 1;
  if (n > max) fail(429, 'Slow down — too many requests. Try again in a bit.');
  await st.set(key, String(n));
}
const pub = u => u && ({ id: u.id, username: u.username, displayName: u.displayName, bio: u.bio || '', avatar: u.avatar || null, followers: (u.followers || []).length, following: (u.following || []).length, created: u.created });
async function userCache(d) { const m = new Map(); return async id => { if (!m.has(id)) m.set(id, d.users.get('u/' + id, { type: 'json' })); return m.get(id); }; }
async function byName(d, name) { const id = await d.users.get('n/' + String(name || '').toLowerCase()); return id ? d.users.get('u/' + id, { type: 'json' }) : null; }
const body = async (req, max = 64 * 1024) => { const t = await req.text(); if (t.length > max) fail(413, 'Request too large'); try { return t ? JSON.parse(t) : {}; } catch { fail(400, 'Bad JSON'); } };
const need = u => { if (!u) fail(401, 'Log in first'); return u; };
async function listAll(store, prefix) { const r = await store.list({ prefix }); return r.blobs.map(b => b.key).sort(); }

/* ---------------- media (chunked; ≤4 MB per part so it fits function payload limits) ---------------- */
const MEDIA_TYPES = { image: /^image\/(jpeg|png|webp|gif)$/, audio: /^audio\/(wav|x-wav|wave|mpeg|mp3|mp4|x-m4a|m4a|aac|webm|ogg)$/, project: /^audio\/wav$/ };
async function mediaInit(d, u, b) {
  const kind = String(b.kind || ''), type = String(b.type || '').toLowerCase(), size = Math.floor(+b.size || 0);
  if (!MEDIA_TYPES[kind] || !MEDIA_TYPES[kind].test(type)) fail(400, 'Unsupported file type');
  const max = kind === 'image' ? LIMITS.image : kind === 'project' ? LIMITS.project : (b.story ? LIMITS.storyAudio : LIMITS.audio);
  if (!size || size > max) fail(413, `File too large (max ${Math.round(max / MB)} MB)`);
  const parts = Math.ceil(size / LIMITS.chunk), key = `${kind}/${u.id}/${newId()}`;
  await d.media.setJSON('m/' + key, { key, kind, type, size, parts, uid: u.id, got: [], done: false, created: Date.now() });
  return { key, parts, chunk: LIMITS.chunk };
}
async function mediaPut(d, u, key, n, req) {
  const meta = await d.media.get('m/' + key, { type: 'json' }); if (!meta || meta.uid !== u.id) fail(404, 'Upload not found');
  if (!(n >= 0 && n < meta.parts)) fail(400, 'Bad part');
  const buf = await req.arrayBuffer(); const expect = n < meta.parts - 1 ? LIMITS.chunk : meta.size - LIMITS.chunk * (meta.parts - 1);
  if (buf.byteLength !== expect) fail(400, `Part size mismatch (${buf.byteLength} ≠ ${expect})`);
  if (n === 0 && meta.kind === 'image') { const b = new Uint8Array(buf, 0, 12), sig = Buffer.from(b).toString('hex'); if (!/^(ffd8ff|89504e47|47494638|52494646)/.test(sig)) fail(400, 'Not an image'); }
  await d.media.set(`d/${key}/${n}`, buf);
  meta.got = [...new Set([...(meta.got || []), n])]; meta.done = meta.got.length === meta.parts;
  await d.media.setJSON('m/' + key, meta);
  return { ok: true, done: meta.done };
}
async function mediaGet(d, getUser, key, n) {
  const meta = await d.media.get('m/' + key, { type: 'json' }); if (!meta || !meta.done) return err(404, 'Not found');
  if (meta.kind === 'project') { const u = await getUser(); if (!u || u.id !== meta.uid) return err(403, 'Private'); }
  const data = await d.media.get(`d/${key}/${n}`, { type: 'arrayBuffer' }); if (!data) return err(404, 'Not found');
  return new Response(data, { headers: { 'content-type': n === 0 && meta.parts === 1 ? meta.type : 'application/octet-stream', 'x-parts': String(meta.parts), 'x-size': String(meta.size), 'x-type': meta.type, 'access-control-expose-headers': 'x-parts,x-size,x-type', 'cache-control': meta.kind === 'project' ? 'private, max-age=3600' : 'public, max-age=31536000, immutable' } });
}
async function mediaDel(d, key) { const meta = await d.media.get('m/' + key, { type: 'json' }); if (!meta) return; for (let i = 0; i < meta.parts; i++) await d.media.delete(`d/${key}/${i}`); await d.media.delete('m/' + key); }
async function ownMedia(d, u, key, kind) { if (!key) return null; const m = await d.media.get('m/' + key, { type: 'json' }); if (!m || m.uid !== u.id || !m.done || (kind && m.kind !== kind)) fail(400, 'Upload missing or not finished'); return m; }

/* ---------------- posts ---------------- */
async function postOut(p, me, getU) {
  const a = await getU(p.uid); if (!a) return null;
  const cs = await Promise.all((p.comments || []).slice(-50).map(async c => { const cu = await getU(c.uid); return cu && { id: c.id, text: c.text, created: c.created, user: { username: cu.username, displayName: cu.displayName, avatar: cu.avatar || null } }; }));
  return { id: p.id, title: p.title, caption: p.caption, audio: p.audio, cover: p.cover, dur: p.dur, bpm: p.bpm, key: p.key, kind: p.kind, created: p.created, likes: (p.likes || []).length, liked: !!(me && (p.likes || []).includes(me.id)), comments: cs.filter(Boolean), user: { username: a.username, displayName: a.displayName, avatar: a.avatar || null } };
}

/* ---------------- router ---------------- */
export const createHandler = ({ db, backend, clientIp }) => async (req, context) => {
  const d = db(req), url = new URL(req.url), path = url.pathname.replace(/^\/api\/?/, '').replace(/\/+$/, ''), seg = path.split('/').map(decodeURIComponent), M = req.method;
  try {
    // CSRF: every state-changing request must carry our custom header (forces a CORS preflight cross-site)
    if (M !== 'GET' && M !== 'HEAD' && req.headers.get('x-militia') !== '1') fail(403, 'Missing app header');
    const me = (M === 'GET' && seg[0] === 'media') ? null : await currentUser(req, d), who = me ? me.id : clientIp(req, context);
    if (M !== 'GET') await limit(d, 'w', who, 240, 600);           // general write budget: 240 writes / 10 min
    const r = seg[0];

    if (r === 'health') return json({ ok: true, time: Date.now(), backend });

    /* ---- auth ---- */
    if (r === 'auth') {
      if (seg[1] === 'signup' && M === 'POST') {
        await limit(d, 'signup', clientIp(req, context), 5, 3600);
        const b = await body(req), username = String(b.username || '').trim().toLowerCase(), pw = String(b.password || '');
        if (!USER_RE.test(username)) fail(400, 'Username: 3–20 letters, numbers, _ or .');
        if (pw.length < 8 || pw.length > 200) fail(400, 'Password must be at least 8 characters');
        const email = b.email ? String(b.email).trim().toLowerCase().slice(0, 120) : '';
        if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'That email looks off');
        const id = newId().slice(-12) + randomBytes(3).toString('hex');
        const claim = await d.users.set('n/' + username, id, { onlyIfNew: true });
        if (claim && claim.modified === false) fail(409, 'That username is taken');
        if (email) { const c2 = await d.users.set('e/' + email, id, { onlyIfNew: true }); if (c2 && c2.modified === false) { await d.users.delete('n/' + username); fail(409, 'That email already has an account'); } }
        const { salt, hash } = await hashPw(pw);
        const u = { id, username, email, displayName: clean(b.displayName || username, LIMITS.name) || username, bio: '', avatar: null, salt, hash, sessVer: 0, followers: [], following: [], created: Date.now() };
        await d.users.setJSON('u/' + id, u);
        return json({ user: pub(u) }, 201, { 'set-cookie': cookie(req, await makeSession(d, id, 0), SESSION_DAYS * 86400) });
      }
      if (seg[1] === 'login' && M === 'POST') {
        await limit(d, 'login', clientIp(req, context), 10, 900);
        const b = await body(req), login = String(b.login || '').trim().toLowerCase(), pw = String(b.password || '');
        const id = await d.users.get((login.includes('@') ? 'e/' : 'n/') + login), u = id && await d.users.get('u/' + id, { type: 'json' });
        if (!u || !(await checkPw(pw, u))) { if (!u) await hashPw(pw); fail(401, 'Wrong username or password'); }
        return json({ user: pub(u) }, 200, { 'set-cookie': cookie(req, await makeSession(d, u.id, u.sessVer || 0), SESSION_DAYS * 86400) });
      }
      if (seg[1] === 'logout' && M === 'POST') return json({ ok: true }, 200, { 'set-cookie': cookie(req, '', 0) });
      fail(404, 'Not found');
    }

    if (r === 'me') {
      if (M === 'GET') return json({ user: me ? { ...pub(me), email: me.email || '' } : null });
      need(me);
      if (M === 'PATCH') {
        const b = await body(req);
        if (b.displayName != null) me.displayName = clean(b.displayName, LIMITS.name) || me.username;
        if (b.bio != null) me.bio = clean(b.bio, LIMITS.bio, true);
        if (b.avatar !== undefined) { if (b.avatar) await ownMedia(d, me, b.avatar, 'image'); if (me.avatar && me.avatar !== b.avatar) await mediaDel(d, me.avatar); me.avatar = b.avatar || null; }
        await d.users.setJSON('u/' + me.id, me); return json({ user: pub(me) });
      }
      if (M === 'DELETE') { // delete account + everything it owns
        const b = await body(req); if (!(await checkPw(String(b.password || ''), me))) fail(401, 'Password needed to delete the account');
        await deleteAccount(d, me); return json({ ok: true }, 200, { 'set-cookie': cookie(req, '', 0) });
      }
    }

    /* ---- media ---- */
    if (r === 'media') {
      if (M === 'POST' && seg.length === 1) { need(me); await limit(d, 'up', me.id, 60, 3600); return json(await mediaInit(d, me, await body(req))); }
      const n = +seg[seg.length - 1], key = seg.slice(1, -1).join('/');
      if (!/^(image|audio|project)\/[a-z0-9]+\/[a-z0-9]+$/.test(key) || !Number.isInteger(n)) fail(404, 'Not found');
      if (M === 'PUT') { need(me); return json(await mediaPut(d, me, key, n, req)); }
      if (M === 'GET') return mediaGet(d, () => currentUser(req, d), key, n);
    }

    /* ---- feed + posts ---- */
    if (r === 'feed' && M === 'GET') {
      const keys = await listAll(d.posts, 'p/'), before = url.searchParams.get('before'), only = url.searchParams.get('user');
      const fol = url.searchParams.get('following') && me ? new Set(me.following || []) : null;
      let ks = before ? keys.filter(k => k > 'p/' + before) : keys;
      const getU = await userCache(d); let target = null; if (only) { target = await byName(d, only); if (!target) return json({ posts: [] }); }
      const out = [];
      for (let i = 0; i < ks.length && out.length < 20; i += 10) {
        const batch = await Promise.all(ks.slice(i, i + 10).map(k => d.posts.get(k, { type: 'json' })));
        for (const p of batch) if (p && (!target || p.uid === target.id) && (!fol || fol.has(p.uid))) { const o = await postOut(p, me, getU); if (o) out.push(o); if (out.length >= 20) break; }
      }
      return json({ posts: out, next: out.length === 20 ? out[out.length - 1].id : null });
    }
    if (r === 'posts') {
      if (M === 'POST' && seg.length === 1) {
        need(me); await limit(d, 'post', me.id, 20, 3600);
        const b = await body(req); await ownMedia(d, me, b.audio, 'audio'); if (b.cover) await ownMedia(d, me, b.cover, 'image');
        const p = { id: newId(), uid: me.id, title: clean(b.title, 80) || 'Untitled', caption: clean(b.caption, LIMITS.caption, true), audio: b.audio, cover: b.cover || null, dur: Math.max(0, Math.min(3600, +b.dur || 0)), bpm: Math.max(0, Math.min(300, Math.round(+b.bpm || 0))) || null, key: clean(b.key, 6) || null, kind: b.kind === 'beat' ? 'beat' : 'track', likes: [], comments: [], created: Date.now() };
        await d.posts.setJSON('p/' + p.id, p); return json({ post: await postOut(p, me, await userCache(d)) }, 201);
      }
      const id = seg[1]; if (!/^[a-z0-9]{10,40}$/.test(id || '')) fail(404, 'Not found');
      const p = await d.posts.get('p/' + id, { type: 'json' }); if (!p) fail(404, 'Post not found');
      if (seg.length === 2 && M === 'GET') return json({ post: await postOut(p, me, await userCache(d)) });
      if (seg.length === 2 && M === 'DELETE') { need(me); if (p.uid !== me.id) fail(403, 'Not yours'); await d.posts.delete('p/' + id); await mediaDel(d, p.audio); if (p.cover) await mediaDel(d, p.cover); return json({ ok: true }); }
      if (seg[2] === 'like' && M === 'POST') { need(me); const l = new Set(p.likes || []); l.has(me.id) ? l.delete(me.id) : l.add(me.id); p.likes = [...l]; await d.posts.setJSON('p/' + id, p); return json({ likes: p.likes.length, liked: l.has(me.id) }); }
      if (seg[2] === 'comments' && M === 'POST') {
        need(me); await limit(d, 'cmt', me.id, 60, 3600); const b = await body(req), text = clean(b.text, LIMITS.comment, true); if (!text) fail(400, 'Say something');
        p.comments = [...(p.comments || []), { id: newId(), uid: me.id, text, created: Date.now() }].slice(-200); await d.posts.setJSON('p/' + id, p);
        return json({ post: await postOut(p, me, await userCache(d)) }, 201);
      }
      if (seg[2] === 'comments' && seg[3] && M === 'DELETE') { need(me); const c = (p.comments || []).find(x => x.id === seg[3]); if (!c || (c.uid !== me.id && p.uid !== me.id)) fail(403, 'Not yours'); p.comments = p.comments.filter(x => x !== c); await d.posts.setJSON('p/' + id, p); return json({ ok: true }); }
    }

    /* ---- users + follows ---- */
    if (r === 'users') {
      if (seg.length === 1 && M === 'GET') {
        const q = String(url.searchParams.get('q') || '').toLowerCase().slice(0, 20), names = (await listAll(d.users, 'n/')).map(k => k.slice(2)).filter(n => !q || n.includes(q)).slice(0, 30);
        const us = await Promise.all(names.map(n => byName(d, n))); return json({ users: us.filter(Boolean).map(u => ({ ...pub(u), isFollowing: !!(me && (me.following || []).includes(u.id)) })) });
      }
      const u = await byName(d, seg[1]); if (!u) fail(404, 'No such artist');
      if (seg.length === 2 && M === 'GET') return json({ user: { ...pub(u), isFollowing: !!(me && (u.followers || []).includes(me.id)), isMe: !!(me && me.id === u.id) } });
      if (seg[2] === 'follow' && M === 'POST') {
        need(me); if (u.id === me.id) fail(400, 'That’s you'); await limit(d, 'fol', me.id, 100, 3600);
        const fresh = await d.users.get('u/' + me.id, { type: 'json' }), on = !(fresh.following || []).includes(u.id);
        fresh.following = on ? [...(fresh.following || []), u.id] : (fresh.following || []).filter(x => x !== u.id);
        u.followers = on ? [...new Set([...(u.followers || []), me.id])] : (u.followers || []).filter(x => x !== me.id);
        await d.users.setJSON('u/' + me.id, fresh); await d.users.setJSON('u/' + u.id, u);
        return json({ following: on, followers: u.followers.length });
      }
    }

    /* ---- stories (24 h) ---- */
    if (r === 'stories') {
      if (M === 'GET' && seg.length === 1) {
        const keys = await listAll(d.stories, 's/'), now = Date.now(), getU = await userCache(d), groups = new Map();
        const all = await Promise.all(keys.map(k => d.stories.get(k, { type: 'json' })));
        for (const s of all) {
          if (!s) continue; if (s.expires < now) { d.stories.delete('s/' + s.id).catch(() => {}); mediaDel(d, s.media).catch(() => {}); continue; }
          const u = await getU(s.uid); if (!u) continue;
          if (!groups.has(u.id)) groups.set(u.id, { user: { username: u.username, displayName: u.displayName, avatar: u.avatar || null }, isMe: !!(me && me.id === u.id), followed: !!(me && (me.following || []).includes(u.id)), items: [] });
          groups.get(u.id).items.push({ id: s.id, kind: s.kind, media: s.media, caption: s.caption, created: s.created, expires: s.expires, seen: !!(me && (s.viewers || []).includes(me.id)), views: me && me.id === s.uid ? (s.viewers || []).length : undefined });
        }
        const out = [...groups.values()].map(g => { g.items.sort((a, b) => a.created - b.created); g.allSeen = g.items.every(i => i.seen); return g; });
        out.sort((a, b) => (b.isMe - a.isMe) || (a.allSeen - b.allSeen) || (b.followed - a.followed) || (b.items[b.items.length - 1].created - a.items[a.items.length - 1].created));
        return json({ stories: out });
      }
      if (M === 'POST' && seg.length === 1) {
        need(me); await limit(d, 'story', me.id, 20, 3600); const b = await body(req), kind = b.kind === 'audio' ? 'audio' : 'image';
        const m = await ownMedia(d, me, b.media, kind); if (kind === 'audio' && m.size > LIMITS.storyAudio) fail(413, 'Story audio max 3 MB');
        const s = { id: newId(), uid: me.id, kind, media: b.media, caption: clean(b.caption, 120), created: Date.now(), expires: Date.now() + STORY_MS, viewers: [] };
        await d.stories.setJSON('s/' + s.id, s); return json({ story: s }, 201);
      }
      const s = await d.stories.get('s/' + seg[1], { type: 'json' }); if (!s || s.expires < Date.now()) fail(404, 'Story expired');
      if (seg[2] === 'view' && M === 'POST') { need(me); if (!(s.viewers || []).includes(me.id)) { s.viewers = [...(s.viewers || []), me.id]; await d.stories.setJSON('s/' + s.id, s); } return json({ ok: true }); }
      if (seg.length === 2 && M === 'DELETE') { need(me); if (s.uid !== me.id) fail(403, 'Not yours'); await d.stories.delete('s/' + s.id); await mediaDel(d, s.media); return json({ ok: true }); }
    }

    /* ---- DMs (polling) ----
       conv doc  c/<a>_<b>  = { users, msgs } (written only when a message is sent)
       inbox doc i/<uid>    = { t: { <otherId>: { last:{text,from,created}, unread } } }  -> thread list + unread dot cost 1 read */
    if (r === 'dm') {
      need(me);
      const inboxOf = async id => (await d.dm.get('i/' + id, { type: 'json' })) || { t: {} };
      if (seg.length === 1 && M === 'GET') {
        const ib = await inboxOf(me.id), getU = await userCache(d);
        const threads = (await Promise.all(Object.entries(ib.t || {}).map(async ([oid, t]) => { const u = await getU(oid); if (!u || !t.last) return null; return { user: { username: u.username, displayName: u.displayName, avatar: u.avatar || null }, last: { text: t.last.text, from: t.last.from === me.id ? 'me' : 'them', created: t.last.created }, unread: t.unread || 0 }; }))).filter(Boolean);
        threads.sort((a, b) => b.last.created - a.last.created); return json({ threads });
      }
      const u = await byName(d, seg[1]); if (!u) fail(404, 'No such artist');
      const cid = 'c/' + [me.id, u.id].sort().join('_');
      if (M === 'GET') {
        const c = await d.dm.get(cid, { type: 'json' }) || { users: [me.id, u.id], msgs: [] }, since = +url.searchParams.get('since') || 0;
        const fresh = c.msgs.filter(m => m.created > since), msgs = fresh.map(m => ({ id: m.id, text: m.text, created: m.created, mine: m.from === me.id }));
        if (fresh.some(m => m.from !== me.id)) { const ib = await inboxOf(me.id); if (ib.t && ib.t[u.id] && ib.t[u.id].unread) { ib.t[u.id].unread = 0; await d.dm.setJSON('i/' + me.id, ib); } } // mark read only when something new arrived
        return json({ user: { username: u.username, displayName: u.displayName, avatar: u.avatar || null }, msgs });
      }
      if (M === 'POST') {
        await limit(d, 'dm', me.id, 120, 3600); const b = await body(req), text = clean(b.text, LIMITS.dm, true); if (!text) fail(400, 'Empty message'); if (u.id === me.id) fail(400, 'That’s you');
        const c = await d.dm.get(cid, { type: 'json' }) || { users: [me.id, u.id].sort(), msgs: [] };
        const m = { id: newId(), from: me.id, text, created: Date.now() }; c.msgs = [...c.msgs, m].slice(-500);
        await d.dm.setJSON(cid, c);
        const last = { text, from: me.id, created: m.created };
        const mine = await inboxOf(me.id); mine.t = mine.t || {}; mine.t[u.id] = { last, unread: 0 }; await d.dm.setJSON('i/' + me.id, mine);
        const theirs = await inboxOf(u.id); theirs.t = theirs.t || {}; theirs.t[me.id] = { last, unread: ((theirs.t[me.id] || {}).unread || 0) + 1 }; await d.dm.setJSON('i/' + u.id, theirs);
        return json({ msg: { id: m.id, text, created: m.created, mine: true } }, 201);
      }
    }

    /* ---- Studio projects ---- */
    if (r === 'projects') {
      need(me); const pre = `pr/${me.id}/`;
      if (seg.length === 1 && M === 'GET') { const ks = await listAll(d.proj, pre); const ps = await Promise.all(ks.map(async k => { const data = await d.proj.get(k, { type: 'json' }); return data && { data }; })); return json({ projects: ps.filter(Boolean).map(x => ({ id: x.data.id, name: x.data.name, bpm: x.data.bpm, tracks: x.data.tracks.length, updated: x.data.updated })).sort((a, b) => b.updated - a.updated) }); }
      const id = seg[1]; if (!/^[a-z0-9]{6,40}$/.test(id || '')) fail(404, 'Not found');
      if (M === 'GET') { const p = await d.proj.get(pre + id, { type: 'json' }); if (!p) fail(404, 'Project not found'); return json({ project: p }); }
      if (M === 'PUT') {
        await limit(d, 'proj', me.id, 60, 3600); const b = await body(req, 256 * 1024);
        const tracks = (Array.isArray(b.tracks) ? b.tracks : []).slice(0, 24);
        for (const t of tracks) if (t.audio) await ownMedia(d, me, t.audio, 'project');
        const old = await d.proj.get(pre + id, { type: 'json' });
        const p = { id, name: clean(b.name, 40) || 'UNTITLED PROJECT', bpm: Math.max(40, Math.min(240, Math.round(+b.bpm || 92))), key: clean(b.key, 6), master: Math.max(0, Math.min(1, +b.master || 0.66)), loop: !!b.loop, click: !!b.click,
          tracks: tracks.map(t => ({ name: clean(t.name, 24) || 'Track', color: /^#[0-9a-fA-F]{6}$/.test(t.color) ? t.color : '#F4C430', audio: t.audio || null, offset: Math.max(0, +t.offset || 0), trimS: Math.max(0, +t.trimS || 0), trimE: Math.max(0, +t.trimE || 0), fader: Math.max(0, Math.min(1, +t.fader)), pan: Math.max(0, Math.min(1, +t.pan)), mute: !!t.mute, solo: !!t.solo, fx: t.fx && typeof t.fx === 'object' ? t.fx : null, fxPreset: clean(t.fxPreset, 20), src: clean(t.src, 80) })),
          created: old ? old.created : Date.now(), updated: Date.now() };
        await d.proj.setJSON(pre + id, p);
        if (old) { const keep = new Set(p.tracks.map(t => t.audio)); for (const t of old.tracks) if (t.audio && !keep.has(t.audio)) await mediaDel(d, t.audio); }
        return json({ project: { id, name: p.name, updated: p.updated } });
      }
      if (M === 'DELETE') { const p = await d.proj.get(pre + id, { type: 'json' }); if (p) { for (const t of p.tracks) if (t.audio) await mediaDel(d, t.audio); await d.proj.delete(pre + id); } return json({ ok: true }); }
    }
    fail(404, 'Not found');
  } catch (e) {
    if (e instanceof HttpError) return err(e.status, e.message);
    console.error('api error', e); return err(500, 'Server error');
  }
};

async function deleteAccount(d, me) {
  for (const k of await listAll(d.posts, 'p/')) { const p = await d.posts.get(k, { type: 'json' }); if (!p) continue;
    if (p.uid === me.id) { await d.posts.delete(k); await mediaDel(d, p.audio); if (p.cover) await mediaDel(d, p.cover); continue; }
    const l = (p.likes || []).filter(x => x !== me.id), c = (p.comments || []).filter(x => x.uid !== me.id); if (l.length !== (p.likes || []).length || c.length !== (p.comments || []).length) { p.likes = l; p.comments = c; await d.posts.setJSON(k, p); } }
  for (const k of await listAll(d.stories, 's/')) { const s = await d.stories.get(k, { type: 'json' }); if (s && s.uid === me.id) { await d.stories.delete(k); await mediaDel(d, s.media); } }
  { const ib = await d.dm.get('i/' + me.id, { type: 'json' });
    for (const oid of Object.keys((ib && ib.t) || {})) {
      await d.dm.delete('c/' + [me.id, oid].sort().join('_'));
      const o = await d.dm.get('i/' + oid, { type: 'json' }); if (o && o.t && o.t[me.id]) { delete o.t[me.id]; await d.dm.setJSON('i/' + oid, o); }
    }
    await d.dm.delete('i/' + me.id); }
  for (const k of await listAll(d.proj, `pr/${me.id}/`)) { const p = await d.proj.get(k, { type: 'json' }); if (p) for (const t of p.tracks) if (t.audio) await mediaDel(d, t.audio); await d.proj.delete(k); }
  for (const id of [...(me.following || []), ...(me.followers || [])]) { const u = await d.users.get('u/' + id, { type: 'json' }); if (!u) continue; u.followers = (u.followers || []).filter(x => x !== me.id); u.following = (u.following || []).filter(x => x !== me.id); await d.users.setJSON('u/' + id, u); }
  // leftover uploads (e.g. unfinished)
  for (const k of await listAll(d.media, 'm/')) { if (k.split('/')[2] === me.id) await mediaDel(d, k.slice(2)); }
  if (me.avatar) await mediaDel(d, me.avatar);
  await d.users.delete('n/' + me.username); if (me.email) await d.users.delete('e/' + me.email); await d.users.delete('u/' + me.id);
}
