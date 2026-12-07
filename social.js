/* ============================================================================
   MILITIA STUDIO — Phase 4 social layer (real accounts, feed, stories, follows, DMs).
   Talks to the Netlify Function at /api/* (Netlify Blobs storage). Sessions are an
   httpOnly cookie set by the server — nothing secret lives in this file.
   If the backend is unreachable (e.g. the GitHub Pages copy), screens show an
   honest offline notice instead of fake data.
   ============================================================================ */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const UI = () => window.MSUI;
const toast = t => UI().toast(t);
const LIVE_URL = window.MS_LIVE_URL || '';            // set in index.html once the Netlify site exists
const MB = 1048576;

/* ---------------- API client ---------------- */
const A = { online: false, checked: false, me: null, unread: 0 };
async function req(method, path, body) {
  const h = {}; if (method !== 'GET') h['x-militia'] = '1'; if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(path, { method, credentials: 'same-origin', headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch (e) {}
  if (!r.ok) { const e = new Error((j && j.error) || ('Network error ' + r.status)); e.status = r.status; if (r.status === 401 && A.me && path !== '/api/auth/login') { A.me = null; } throw e; }
  return j;
}
const AUDIO_EXT = { wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', webm: 'audio/webm', mp4: 'audio/mp4' };
const typeOf = f => { const t = (f.type || '').toLowerCase(); if (t && t !== 'application/octet-stream') return t === 'audio/x-wav' || t === 'audio/wave' || t === 'audio/vnd.wave' ? 'audio/wav' : t; const e = (f.name || '').split('.').pop().toLowerCase(); return AUDIO_EXT[e] || (/(jpe?g)$/.test(e) ? 'image/jpeg' : e === 'png' ? 'image/png' : ''); };
async function upload(blob, kind, opts = {}, onProg) {
  const type = typeOf(blob); const init = await req('POST', '/api/media', { kind, type, size: blob.size, story: !!opts.story });
  for (let i = 0; i < init.parts; i++) {
    const part = blob.slice(i * init.chunk, Math.min(blob.size, (i + 1) * init.chunk));
    let ok = false, lastErr = null;
    for (let tries = 0; tries < 3 && !ok; tries++) {
      const r = await fetch(`/api/media/${init.key}/${i}`, { method: 'PUT', credentials: 'same-origin', headers: { 'x-militia': '1', 'content-type': 'application/octet-stream' }, body: part }).catch(e => ({ ok: false, json: async () => ({ error: e.message }) }));
      if (r.ok) ok = true; else { lastErr = (await r.json().catch(() => ({}))).error || 'Upload failed'; if (r.status && r.status < 500 && r.status !== 429) break; await new Promise(z => setTimeout(z, 800 * (tries + 1))); }
    }
    if (!ok) throw new Error(lastErr || 'Upload failed');
    onProg && onProg((i + 1) / init.parts);
  }
  return init.key;
}
const mediaUrl = key => `/api/media/${key}/0`;
const mcache = new Map();
async function fetchMedia(key) {
  if (mcache.has(key)) return mcache.get(key).slice(0);
  const r0 = await fetch(mediaUrl(key), { credentials: 'same-origin' }); if (!r0.ok) throw new Error('Couldn’t load media (' + r0.status + ')');
  const n = +r0.headers.get('x-parts') || 1, parts = [new Uint8Array(await r0.arrayBuffer())];
  for (let i = 1; i < n; i++) { const r = await fetch(`/api/media/${key}/${i}`, { credentials: 'same-origin' }); if (!r.ok) throw new Error('Media part missing'); parts.push(new Uint8Array(await r.arrayBuffer())); }
  const tot = parts.reduce((a, p) => a + p.length, 0), out = new Uint8Array(tot); let o = 0; parts.forEach(p => { out.set(p, o); o += p.length; });
  if (!key.startsWith('project/') && mcache.size < 12) mcache.set(key, out.buffer);
  return out.buffer.slice(0);
}
async function init() {
  // GitHub Pages is static-only: skip the probe there (avoids a 404) and show the offline notice.
  if (/\.github\.io$/.test(location.hostname)) A.online = false;
  else try { const c = new AbortController(); const t = setTimeout(() => c.abort(), 5000); const r = await fetch('/api/health', { signal: c.signal, cache: 'no-store' }); clearTimeout(t); A.online = r.ok && /json/.test(r.headers.get('content-type') || ''); } catch (e) { A.online = false; }
  if (A.online) { try { A.me = (await req('GET', '/api/me')).user; } catch (e) { A.me = null; } }
  A.checked = true; document.body.classList.toggle('authed', !!A.me);
  pollUnread(); window.dispatchEvent(new Event('ms-auth'));
}
window.MSAPI = { online: () => A.online, user: () => A.me, req, upload, fetchMedia, mediaUrl, requireLogin: why => authSheet('login', why) };

/* ---------------- small UI helpers ---------------- */
const ago = t => { const s = (Date.now() - t) / 1000; if (s < 60) return 'now'; if (s < 3600) return Math.floor(s / 60) + 'm'; if (s < 86400) return Math.floor(s / 3600) + 'h'; if (s < 604800) return Math.floor(s / 86400) + 'd'; return new Date(t).toLocaleDateString(); };
const hash = s => { let h = 7; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const initials = u => (String(u.displayName || u.username || '?').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2) || '?').toUpperCase();
const av = (u, style = '') => u && u.avatar ? `<img class="av" src="${esc(mediaUrl(u.avatar))}" alt="" loading="lazy" style="object-fit:cover;${style}">` : UI().avatar(esc(initials(u || {})), hash(u && u.username) % 5, style);
const fmtT = s => { s = Math.max(0, s || 0); return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
const ic = n => UI().ic(n);
const playIco = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>', pauseIco = '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>';
function openSheet(html) { const s = $('#sheet'); s.innerHTML = `<div class="pan" role="dialog">${html}</div>`; s.hidden = false; }
function closeSheet() { const s = $('#sheet'); s.hidden = true; s.innerHTML = ''; }
const offlineNote = () => `<div class="notice blk soon" style="margin-bottom:14px">✦ <b>Offline copy.</b> Accounts, the feed, stories and DMs run on the live app${LIVE_URL ? ` — <a class="gt" style="font-weight:700" href="${esc(LIVE_URL)}">${esc(LIVE_URL.replace(/^https?:\/\//, ''))}</a>` : ''}. The Studio, My Sounds and the beat builder still work here.</div>`;
async function compressImage(file, max, q = 0.84) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That image can’t be read')); i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#0A0A0A'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
    let b = await new Promise(r => c.toBlob(r, 'image/jpeg', q)); if (b.size > 1.4 * MB) b = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.6));
    return b;
  } finally { URL.revokeObjectURL(url); }
}
const audioDuration = file => new Promise(res => { const u = URL.createObjectURL(file), a = new Audio(); const done = v => { URL.revokeObjectURL(u); res(v); }; a.preload = 'metadata'; a.onloadedmetadata = () => done(isFinite(a.duration) ? a.duration : 0); a.onerror = () => done(0); setTimeout(() => done(0), 6000); a.src = u; });

/* ---------------- audio player (Web Audio via the Studio context — robust on iPad Safari) ---------------- */
const PL = { id: null, src: null, buf: null, t0: 0, raf: 0, loading: false, onend: null };
const decodeCache = new Map();
async function playKey(id, key, onState) {
  if (PL.id === id) { stopPlayer(); return; }
  stopPlayer(); PL.id = id; PL.loading = true; onState && onState('loading');
  const ctxP = window.Studio.ensureCtx();                     // created + resumed inside the tap (iOS unlock)
  try {
    const c = await ctxP; let buf = decodeCache.get(key);
    if (!buf) { const ab = await fetchMedia(key); buf = await new Promise((res, rej) => { const p = c.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej); }); if (decodeCache.size > 6) decodeCache.delete(decodeCache.keys().next().value); decodeCache.set(key, buf); }
    if (PL.id !== id) return;
    const s = c.createBufferSource(), g = c.createGain(); s.buffer = buf; g.gain.value = 0.9; s.connect(g); g.connect(c.destination);
    s.onended = () => { if (PL.src === s) { stopPlayer(); } };
    s.start(); PL.src = s; PL.buf = buf; PL.t0 = c.currentTime; PL.loading = false; PL.onState = onState; onState && onState('playing');
    const tick = () => { if (PL.src !== s) return; const p = (c.currentTime - PL.t0) / buf.duration; onState && onState('tick', Math.min(1, p), c.currentTime - PL.t0, buf.duration); PL.raf = requestAnimationFrame(tick); }; tick();
  } catch (e) { if (PL.id === id) { PL.id = null; onState && onState('stopped'); } toast(e.message || 'Couldn’t play'); }
}
function stopPlayer() { const s = PL.src, cb = PL.onState; PL.id = null; PL.src = null; cancelAnimationFrame(PL.raf); if (s) { try { s.onended = null; s.stop(); } catch (e) {} } cb && cb('stopped'); PL.onState = null; }

/* ---------------- state ---------------- */
const ST = { posts: new Map(), feedTab: 'all', stories: [], mounted: null, sub: null, polls: [], chat: null };
function clearPolls() { ST.polls.forEach(clearInterval); ST.polls = []; clearTimeout(ST.chatT); }
// chat polling backs off (4 s -> 20 s) while nothing new arrives and pauses while the tab is hidden; any new message resets it
function chatPoll(sub) {
  clearTimeout(ST.chatT);
  const tick = async () => { if (!ST.chat || ST.chat.user !== sub) return; if (!document.hidden) await loadChat(sub); if (ST.chat && ST.chat.user === sub) ST.chatT = setTimeout(tick, ST.chat.delay || 4000); };
  ST.chatT = setTimeout(tick, 4000);
}

/* ---------------- auth ---------------- */
function authForm(mode, why) {
  return `<div class="authbox"><div class="aitabs" style="margin-bottom:12px"><a href="javascript:void 0" data-x="authmode" data-k="login" class="${mode === 'login' ? 'on' : ''}">Log in</a><a href="javascript:void 0" data-x="authmode" data-k="signup" class="${mode === 'signup' ? 'on' : ''}">Create account</a></div>
  ${why ? `<p class="mut" style="font-size:13px;margin:0 0 10px">${esc(why)}</p>` : ''}
  <form class="aform" data-mode="${mode}" autocomplete="on" onsubmit="return false">
    ${mode === 'signup' ? `<label>Display name<input name="displayName" maxlength="40" placeholder="Melitia Marie" autocomplete="name"></label><label>Username<input name="username" maxlength="20" placeholder="melitiamarie" autocapitalize="none" autocomplete="username" required></label><label>Email <small>(optional, for login)</small><input name="email" type="email" maxlength="120" autocapitalize="none" autocomplete="email"></label>`
    : `<label>Username or email<input name="login" maxlength="120" autocapitalize="none" autocomplete="username" required></label>`}
    <label>Password<input name="password" type="password" minlength="8" maxlength="200" autocomplete="${mode === 'signup' ? 'new-password' : 'current-password'}" required></label>
    <div class="aerr" hidden></div>
    <button class="btn gold" data-x="authgo" style="width:100%;margin-top:6px">${mode === 'signup' ? 'Create my account' : 'Log in'}</button>
  </form></div>`;
}
function authSheet(mode = 'login', why) {
  if (!A.online) { toast('Accounts need the live app'); return; }
  openSheet(`<div class="grab"></div><div class="row" style="justify-content:space-between;margin-bottom:12px"><div class="wm gt" style="font-size:18px">MILITIA STUDIO</div><button class="ibtn" data-x="close">${ic('x')}</button></div>${authForm(mode, why)}`);
}
async function authGo(btn) {
  const f = btn.closest('form'), mode = f.dataset.mode, data = Object.fromEntries(new FormData(f).entries()), errEl = $('.aerr', f);
  btn.disabled = true; errEl.hidden = true;
  try {
    const r = await req('POST', '/api/auth/' + mode, data); A.me = r.user; document.body.classList.add('authed');
    if (!$('#sheet').hidden) closeSheet(); toast(mode === 'signup' ? `Welcome to Militia Studio, ${r.user.displayName} 👑` : `Welcome back, ${r.user.displayName}`);
    pollUnread(); window.dispatchEvent(new Event('ms-auth')); window.dispatchEvent(new HashChangeEvent('hashchange'));
  } catch (e) { errEl.textContent = e.message; errEl.hidden = false; } finally { btn.disabled = false; }
}
async function logout() { try { await req('POST', '/api/auth/logout', {}); } catch (e) {} A.me = null; document.body.classList.remove('authed', 'has-unread'); closeSheet(); toast('Logged out'); location.hash = '#home'; window.dispatchEvent(new HashChangeEvent('hashchange')); }

/* ---------------- feed ---------------- */
function postHTML(p) {
  ST.posts.set(p.id, p); const mine = A.me && A.me.username === p.user.username, seed = hash(p.id);
  return `<article class="post rp" data-post="${esc(p.id)}">${p.cover ? `<img class="art" src="${esc(mediaUrl(p.cover))}" alt="" loading="lazy" style="object-fit:cover;width:100%;height:100%">` : UI().art(seed % 60, seed % 5)}<div class="shade"></div>
    <div class="top"><span class="badge">${p.kind === 'beat' ? 'Beat' : 'Track'}${p.bpm ? ' · ' + p.bpm + ' BPM' : ''}${p.key ? ' · ' + esc(p.key) : ''}</span>${mine ? `<button class="ibtn" style="width:34px;height:34px;background:rgba(0,0,0,.35)" data-x="postmenu" data-id="${esc(p.id)}" aria-label="Post options">${ic('more')}</button>` : `<span class="mut" style="font-size:11px">${ago(p.created)}</span>`}</div>
    <button class="play" data-x="play" data-id="${esc(p.id)}" aria-label="Play">${PL.id === p.id ? pauseIco : playIco}</button>
    <div class="meta"><a class="who" href="#profile/${esc(p.user.username)}">${av(p.user)}<span>${esc(p.user.displayName)}<small class="mut" style="display:block;font-weight:500;font-size:11px">@${esc(p.user.username)}</small></span></a>
      <h3 class="gt">${esc(p.title)}</h3>${p.caption ? `<p class="cap">${esc(p.caption)}</p>` : ''}
      <div class="pbar"><i style="width:0%"></i></div><div class="snd"><span class="ptime">${fmtT(0)} / ${fmtT(p.dur)}</span></div></div>
    <div class="acts">
      <button class="act ${p.liked ? 'on' : ''}" data-x="like" data-id="${esc(p.id)}" aria-label="Like"><span class="c">${ic('heart')}</span><span class="n">${p.likes}</span></button>
      <button class="act" data-x="comments" data-id="${esc(p.id)}" aria-label="Comments"><span class="c">${ic('chat')}</span><span class="n">${p.comments.length}</span></button>
      <button class="act" data-x="share" data-id="${esc(p.id)}" aria-label="Share"><span class="c">${ic('share')}</span>Share</button>
    </div></article>`;
}
function introCard() {
  return `<div class="card intro"><span class="badge new">Intro</span><h3 class="wm gt" style="margin:10px 0 6px;font-size:18px">THE FEED IS FRESH</h3><p class="mut" style="font-size:13px;margin:0 0 12px">No posts yet${ST.feedTab === 'following' ? ' from artists you follow' : ''}. Make something in the Studio, then tap <b>Post</b> — or upload an MP3/WAV with a cover. Everything here is real: likes, comments and follows are saved to your account.</p><div class="row" style="flex-wrap:wrap;gap:10px">${A.me ? `<button class="btn gold" data-x="compose">+ Post a track</button>` : `<button class="btn gold" data-x="login">Log in / Sign up</button>`}<a class="btn ghost" href="#studio">Open Studio</a></div></div>`;
}
function homeHTML() {
  return `<div class="wrap screen">
  <div class="hdr">${UI().logo()}<div class="row">${A.me ? `<button class="btn gold sm" data-x="compose">${ic('plus').replace('<svg', '<svg style="width:18px;height:18px;stroke:#0A0A0A;fill:none;stroke-width:2.4"')} Post</button><a href="#profile" class="meav">${av(A.me, 'width:40px;height:40px;border-radius:50%;border:2px solid #D4AF37')}</a>` : A.online ? `<button class="btn gold sm" data-x="login">Log in</button>` : ''}</div></div>
  ${A.checked && !A.online ? offlineNote() : ''}
  <div class="stories" id="storyRow">${A.online ? storiesHTML() : ''}</div>
  ${A.online ? `<div class="chips" style="margin-bottom:14px"><button class="chip ${ST.feedTab === 'all' ? 'on' : ''}" data-x="feedtab" data-k="all">For You</button><button class="chip ${ST.feedTab === 'following' ? 'on' : ''}" data-x="feedtab" data-k="following">Following</button></div>` : ''}
  <div class="feed" id="feed">${A.online ? '<div class="card skel">Loading the feed…</div>' : A.checked ? introCard() : '<div class="card skel">Connecting…</div>'}</div>
  <p class="proto">MILITIA STUDIO · BY MELITIA MARIE PRODUCTIONS / I AM</p>
</div>`;
}
async function loadFeed() {
  const el = $('#feed'); if (!el) return;
  if (ST.feedTab === 'following' && !A.me) { el.innerHTML = introCard(); return; }
  try { const { posts } = await req('GET', '/api/feed' + (ST.feedTab === 'following' ? '?following=1' : '')); if (!$('#feed')) return; el.innerHTML = posts.length ? posts.map(postHTML).join('') : introCard(); }
  catch (e) { el.innerHTML = `<div class="card skel">Couldn’t load the feed: ${esc(e.message)}</div>`; }
}
function setPlayUI(id) {
  return (state, frac, t, dur) => {
    $$(`[data-post="${CSS.escape(id)}"]`).forEach(card => {
      if (state === 'tick') { const b = $('.pbar i', card); if (b) b.style.width = (frac * 100).toFixed(1) + '%'; const tt = $('.ptime', card); if (tt) tt.textContent = `${fmtT(t)} / ${fmtT(dur)}`; return; }
      card.classList.toggle('playing', state === 'playing'); card.classList.toggle('loading', state === 'loading');
      const pb = $('[data-x="play"]', card); if (pb) pb.innerHTML = state === 'playing' || state === 'loading' ? pauseIco : playIco;
      if (state === 'stopped') { const b = $('.pbar i', card); if (b) b.style.width = '0%'; }
    });
  };
}
function commentsSheet(id) {
  const p = ST.posts.get(id); if (!p) return;
  const list = p.comments.length ? p.comments.map(c => `<div class="cmt">${av(c.user, 'width:34px;height:34px;border-radius:50%;flex:none')}<div style="min-width:0;flex:1"><b><a href="#profile/${esc(c.user.username)}">${esc(c.user.displayName)}</a> <small class="mut">${ago(c.created)}</small></b><p>${esc(c.text)}</p></div>${A.me && (A.me.username === c.user.username || A.me.username === p.user.username) ? `<button class="mini" data-x="delcmt" data-id="${esc(p.id)}" data-k="${esc(c.id)}" aria-label="Delete comment">✕</button>` : ''}</div>`).join('') : '<p class="mut" style="font-size:13px">No comments yet — be the first.</p>';
  openSheet(`<div class="grab"></div><div class="row" style="justify-content:space-between;margin-bottom:10px"><div><div class="wm gt" style="font-size:16px">${esc(p.title)}</div><div class="mut" style="font-size:12px">${p.comments.length} comment${p.comments.length === 1 ? '' : 's'}</div></div><button class="ibtn" data-x="close">${ic('x')}</button></div>
    <div class="cmts">${list}</div>
    ${A.me ? `<form class="compose" style="padding:12px 0 0" onsubmit="return false"><input id="cmtin" maxlength="300" placeholder="Add a comment…" autocomplete="off"><button class="mmbtn" style="padding:11px" data-x="sendcmt" data-id="${esc(p.id)}" aria-label="Send">${ic('send')}</button></form>` : `<button class="btn gold" data-x="login" style="width:100%;margin-top:10px">Log in to comment</button>`}`);
}
function refreshCard(p) { ST.posts.set(p.id, p); $$(`[data-post="${CSS.escape(p.id)}"]`).forEach(card => { if (!card.classList.contains('rp')) return; const l = $('[data-x="like"]', card); if (l) { l.classList.toggle('on', p.liked); $('.n', l).textContent = p.likes; } const c = $('[data-x="comments"] .n', card); if (c) c.textContent = p.comments.length; }); }

/* ---------------- composer (post a track/beat) ---------------- */
let CMP = null;
function compose(preset = {}) {
  if (!A.online) { toast('Posting needs the live app'); return; }
  if (!A.me) { authSheet('login', 'Log in to post'); return; }
  CMP = { file: preset.file || null, cover: null, coverUrl: null, kind: preset.kind || 'track', title: preset.title || '', bpm: preset.bpm || '', key: preset.key || '', dur: preset.dur || 0, fromStudio: !!preset.fromStudio };
  renderCompose();
  if (CMP.file && !CMP.dur) audioDuration(CMP.file).then(d => { if (CMP) CMP.dur = d; });
}
function renderCompose() {
  const c = CMP; if (!c) return;
  openSheet(`<div class="grab"></div><div class="row" style="justify-content:space-between;margin-bottom:12px"><div class="wm gt" style="font-size:18px">POST A ${c.kind === 'beat' ? 'BEAT' : 'TRACK'}</div><button class="ibtn" data-x="close">${ic('x')}</button></div>
  <div class="cgrid">
    <label class="cpick cover-pick">${c.coverUrl ? `<img src="${c.coverUrl}" alt="">` : `<span>${ic('plus')}<b>Cover image</b><small>optional · square looks best</small></span>`}<input type="file" id="cmpCover" accept="image/*" hidden></label>
    <div style="display:grid;gap:10px;min-width:0">
      <label class="cpick audio-pick"><span>${ic('music')}<b>${c.file ? esc(c.file.name) : 'Choose audio'}</b><small>${c.file ? (c.file.size / MB).toFixed(1) + ' MB' + (c.fromStudio ? ' · rendered from Studio' : '') : 'MP3 · M4A · WAV · max 30 MB'}</small></span><input type="file" id="cmpAudio" accept="audio/*,.mp3,.m4a,.wav,.aac" hidden></label>
      <div class="chips"><button class="chip ${c.kind === 'track' ? 'on' : ''}" data-x="cmpkind" data-k="track">Track</button><button class="chip ${c.kind === 'beat' ? 'on' : ''}" data-x="cmpkind" data-k="beat">Beat</button></div>
    </div>
  </div>
  <div class="aform" style="margin-top:12px"><label>Title<input id="cmpTitle" maxlength="80" value="${esc(c.title)}" placeholder="Song title"></label>
  <label>Caption<textarea id="cmpCap" maxlength="500" rows="3" placeholder="Tell the story… #IAM #818">${esc(c.caption || '')}</textarea></label>
  <div class="row" style="gap:10px"><label style="flex:1">BPM<input id="cmpBpm" inputmode="numeric" maxlength="3" value="${esc(c.bpm)}"></label><label style="flex:1">Key<input id="cmpKey" maxlength="6" value="${esc(String(c.key || '').replace('♯', '#'))}"></label></div>
  <div class="aerr" hidden></div>
  <button class="btn gold" data-x="cmpgo" style="width:100%;margin-top:6px">✦ Post to the feed</button></div>`);
}
async function composeGo(btn) {
  const c = CMP, errEl = $('#sheet .aerr'); if (!c) return;
  c.title = $('#cmpTitle').value; c.caption = $('#cmpCap').value; c.bpm = $('#cmpBpm').value; c.key = $('#cmpKey').value;
  const fail = m => { errEl.textContent = m; errEl.hidden = false; };
  if (!c.file) return fail('Choose an audio file first'); if (c.file.size > 30 * MB) return fail('Audio is over 30 MB — export an MP3/M4A instead');
  if (!typeOf(c.file).startsWith('audio/')) return fail('That doesn’t look like an audio file');
  btn.disabled = true; errEl.hidden = true;
  try {
    let cover = null; if (c.cover) { btn.textContent = 'Uploading cover…'; cover = await upload(c.cover, 'image'); }
    const audio = await upload(c.file, 'audio', {}, f => { btn.textContent = `Uploading audio… ${Math.round(f * 100)}%`; });
    btn.textContent = 'Posting…';
    await req('POST', '/api/posts', { title: c.title, caption: c.caption, audio, cover, dur: c.dur, bpm: c.bpm, key: c.key, kind: c.kind });
    CMP = null; closeSheet(); toast('Posted to the feed ✦');
    if (location.hash === '#home' || location.hash === '' ) { ST.feedTab = 'all'; window.dispatchEvent(new HashChangeEvent('hashchange')); } else location.hash = '#home';
  } catch (e) { fail(e.message); btn.disabled = false; btn.textContent = '✦ Post to the feed'; }
}

/* ---------------- stories ---------------- */
function storiesHTML() {
  const mine = ST.stories.find(g => g.isMe), others = ST.stories.filter(g => !g.isMe);
  const me = A.me ? `<div class="story ${mine && mine.allSeen ? 'seen' : ''}"><div class="ringwrap"><button class="ring" data-x="${mine ? 'viewstory' : 'addstory'}" data-k="${A.me ? esc(A.me.username) : ''}" aria-label="Your story">${av(A.me, 'width:100%;height:100%;border-radius:50%;border:3px solid #0A0A0A')}</button><button class="add" data-x="addstory" aria-label="Add to your story">+</button></div>Your story</div>` : '';
  return me + others.map(g => `<button class="story ${g.allSeen ? 'seen' : ''}" data-x="viewstory" data-k="${esc(g.user.username)}"><div class="ring">${av(g.user, 'width:100%;height:100%;border-radius:50%;border:3px solid #0A0A0A')}</div>${esc(g.user.displayName.split(' ')[0])}</button>`).join('')
    + (!ST.stories.length && !A.me ? `<div class="mut" style="font-size:12px;padding:20px 6px">Stories from artists show up here for 24 hours.</div>` : '');
}
async function loadStories() { try { ST.stories = (await req('GET', '/api/stories')).stories; } catch (e) { ST.stories = []; } const r = $('#storyRow'); if (r) r.innerHTML = storiesHTML(); }
let SV = null;
function viewStories(username) {
  const gi = ST.stories.findIndex(g => g.user.username === username); if (gi < 0) return;
  const g = ST.stories[gi], first = Math.max(0, g.items.findIndex(i => !i.seen));
  SV = { gi, ii: first, timer: 0, t0: 0, dur: 6000 }; document.body.classList.add('noscroll'); showStory();
}
function showStory() {
  stopPlayer(); clearTimeout(SV && SV.timer); cancelAnimationFrame(SV && SV.raf);
  const g = ST.stories[SV.gi], it = g && g.items[SV.ii]; if (!it) return closeStory();
  let el = $('#sview'); if (!el) { el = document.createElement('div'); el.id = 'sview'; el.className = 'sview'; document.body.appendChild(el); }
  el.innerHTML = `<div class="sv-in"><div class="sv-bars">${g.items.map((x, i) => `<i><b style="width:${i < SV.ii ? 100 : 0}%"></b></i>`).join('')}</div>
    <div class="sv-head">${av(g.user, 'width:36px;height:36px;border-radius:50%;border:2px solid #D4AF37')}<a href="#profile/${esc(g.user.username)}" data-x="svclose" style="font-weight:700">${esc(g.user.displayName)}</a><span class="mut" style="font-size:12px">${ago(it.created)}</span><span style="flex:1"></span>${g.isMe ? `<span class="mut" style="font-size:12px">👁 ${it.views || 0}</span><button class="ibtn" data-x="delstory" data-k="${esc(it.id)}" aria-label="Delete story" style="width:36px;height:36px">🗑</button>` : ''}<button class="ibtn" data-x="svclose" aria-label="Close" style="width:36px;height:36px">${ic('x')}</button></div>
    <div class="sv-media">${it.kind === 'image' ? `<img src="${esc(mediaUrl(it.media))}" alt="">` : `<div class="sv-audio">${UI().art(hash(it.id) % 60, 3)}<div class="sv-aud-ic">${ic('music')}</div><div class="genwave">${'<b></b>'.repeat(32)}</div></div>`}</div>
    ${it.caption ? `<div class="sv-cap">${esc(it.caption)}</div>` : ''}
    <button class="sv-nav l" data-x="svprev" aria-label="Previous"></button><button class="sv-nav r" data-x="svnext" aria-label="Next"></button></div>`;
  if (A.me && !it.seen && !g.isMe) { it.seen = true; req('POST', `/api/stories/${it.id}/view`, {}).catch(() => {}); }
  g.allSeen = g.items.every(i => i.seen || g.isMe);
  const bar = () => $$('.sv-bars i b', el)[SV.ii];
  const run = dur => { SV.t0 = performance.now(); SV.dur = dur; const step = () => { const f = Math.min(1, (performance.now() - SV.t0) / SV.dur), b = bar(); if (b) b.style.width = f * 100 + '%'; if (f >= 1) return nextStory(); SV.raf = requestAnimationFrame(step); }; SV.raf = requestAnimationFrame(step); };
  if (it.kind === 'audio') { playKey('story:' + it.id, it.media, (st, frac, t, dur) => { if (st === 'playing' && SV) { run(Math.min(30, PL.buf ? PL.buf.duration : 15) * 1000); $$('.sv-audio .genwave b', el).forEach(b => b.style.height = (20 + Math.random() * 70) + '%'); } }); }
  else run(6000);
}
function nextStory() { if (!SV) return; const g = ST.stories[SV.gi]; if (SV.ii + 1 < g.items.length) SV.ii++; else if (SV.gi + 1 < ST.stories.length) { SV.gi++; SV.ii = 0; } else return closeStory(); showStory(); }
function prevStory() { if (!SV) return; if (SV.ii > 0) SV.ii--; else if (SV.gi > 0) { SV.gi--; SV.ii = 0; } showStory(); }
function closeStory() { if (SV) { cancelAnimationFrame(SV.raf); clearTimeout(SV.timer); } SV = null; stopPlayer(); const el = $('#sview'); if (el) el.remove(); document.body.classList.remove('noscroll'); const r = $('#storyRow'); if (r) r.innerHTML = storiesHTML(); }
let STC = null;
function storyComposer() {
  if (!A.me) { authSheet('login', 'Log in to share a story'); return; }
  STC = { file: null, url: null, kind: null };
  renderStoryComposer();
}
function renderStoryComposer() {
  openSheet(`<div class="grab"></div><div class="row" style="justify-content:space-between;margin-bottom:12px"><div class="wm gt" style="font-size:18px">NEW STORY</div><button class="ibtn" data-x="close">${ic('x')}</button></div>
  <p class="mut" style="font-size:13px;margin:0 0 12px">A photo or a short audio clip (max 3 MB). Disappears after 24 hours.</p>
  <div class="row" style="gap:10px;flex-wrap:wrap"><label class="btn ghost">${ic('plus').replace('<svg', '<svg style="width:16px;height:16px;stroke:#F4C430;fill:none;stroke-width:2"')} Photo<input type="file" id="stImg" accept="image/*" hidden></label><label class="btn ghost">${ic('music').replace('<svg', '<svg style="width:16px;height:16px;stroke:#F4C430;fill:none;stroke-width:2"')} Audio clip<input type="file" id="stAud" accept="audio/*,.mp3,.m4a,.wav" hidden></label></div>
  ${STC.file ? `<div class="stprev">${STC.kind === 'image' ? `<img src="${STC.url}" alt="">` : `<div class="card" style="padding:14px">🎵 ${esc(STC.file.name || 'clip')} · ${(STC.file.size / MB).toFixed(2)} MB</div>`}</div>` : ''}
  <div class="aform" style="margin-top:12px"><label>Caption<input id="stCap" maxlength="120" placeholder="optional"></label><div class="aerr" hidden></div>
  <button class="btn gold" data-x="stgo" style="width:100%" ${STC.file ? '' : 'disabled'}>Share to my story</button></div>`);
}
async function storyGo(btn) {
  const errEl = $('#sheet .aerr'); btn.disabled = true; errEl.hidden = true;
  try {
    if (STC.kind === 'audio' && STC.file.size > 3 * MB) throw new Error('Story audio must be under 3 MB');
    const media = await upload(STC.file, STC.kind, { story: true }, f => { btn.textContent = `Uploading… ${Math.round(f * 100)}%`; });
    await req('POST', '/api/stories', { kind: STC.kind, media, caption: $('#stCap').value });
    STC = null; closeSheet(); toast('Added to your story ✦'); loadStories();
  } catch (e) { errEl.textContent = e.message; errEl.hidden = false; btn.disabled = false; btn.textContent = 'Share to my story'; }
}

/* ---------------- profile ---------------- */
function profileHTML(sub) {
  if (!A.checked) return `<div class="wrap screen"><div class="card skel">Loading…</div></div>`;
  if (!A.online) return `<div class="wrap screen" style="max-width:720px"><div class="hdr"><h1 class="wm gt">PROFILE</h1></div>${offlineNote()}</div>`;
  if (!sub && !A.me) return `<div class="wrap screen" style="max-width:520px"><div class="hdr">${UI().logo()}</div><div class="card" style="padding:18px"><h2 class="wm gt" style="font-size:18px;margin:0 0 6px">JOIN MILITIA STUDIO</h2><p class="mut" style="font-size:13px;margin:0 0 14px">Post your tracks, share stories, follow artists and DM collaborators. Your Studio projects save to your account.</p>${authForm('signup')}</div></div>`;
  return `<div class="wrap screen" style="max-width:980px" id="profileRoot"><div class="card skel">Loading profile…</div></div>`;
}
async function loadProfile(sub) {
  const root = $('#profileRoot'); if (!root) return;
  const name = sub || (A.me && A.me.username);
  try {
    const [{ user: u }, { posts }] = await Promise.all([req('GET', '/api/users/' + encodeURIComponent(name)), req('GET', '/api/feed?user=' + encodeURIComponent(name))]);
    if (!$('#profileRoot')) return;
    posts.forEach(p => ST.posts.set(p.id, p));
    root.innerHTML = `<div class="pcover">${UI().art(hash(u.username) % 60, 2)}${u.isMe ? `<div style="position:absolute;top:14px;right:14px" class="row"><button class="ibtn" style="background:rgba(0,0,0,.4)" data-x="editprofile" aria-label="Edit profile">${ic('sliders')}</button></div>` : ''}</div>
    <div class="phead"><div class="pav">${av(u)}</div>
      <h1 class="gt">${esc(u.displayName)}</h1><div class="mut" style="font-size:13px">@${esc(u.username)} · joined ${new Date(u.created).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</div>
      ${u.bio ? `<p style="font-size:14px;max-width:520px;color:#ddd;margin:10px 0 0;white-space:pre-line">${esc(u.bio)}</p>` : u.isMe ? `<p class="mut" style="font-size:13px;margin:10px 0 0">Add a bio so people know your sound.</p>` : ''}
      <div class="stats"><div class="stat card"><b class="gt" id="folN">${u.followers}</b><span>FOLLOWERS</span></div><div class="stat card"><b class="gt">${u.following}</b><span>FOLLOWING</span></div><div class="stat card"><b class="gt">${posts.length}${posts.length === 20 ? '+' : ''}</b><span>POSTS</span></div></div>
      <div class="row" style="flex-wrap:wrap;justify-content:center">${u.isMe ? `<button class="btn gold" data-x="editprofile">Edit Profile</button><button class="btn ghost" data-x="addstory">+ Story</button><button class="btn ghost" data-x="logout">Log out</button>` : `<button class="btn ${u.isFollowing ? 'ghost' : 'gold'}" data-x="follow" data-k="${esc(u.username)}">${u.isFollowing ? 'Following ✓' : 'Follow'}</button><a class="btn ghost" href="#chat/${esc(u.username)}">Message</a>`}</div>
    </div>
    <div class="tabsline"><button class="on">${u.isMe ? 'My posts' : 'Posts'}</button></div>
    ${posts.length ? `<div class="grid pgrid">${posts.map(p => `<button class="tile ptile" style="text-align:left" data-x="play" data-id="${esc(p.id)}" data-post="${esc(p.id)}"><div class="cover">${p.cover ? `<img class="art" src="${esc(mediaUrl(p.cover))}" alt="" loading="lazy" style="object-fit:cover;width:100%;height:100%">` : UI().art(hash(p.id) % 60, hash(p.id) % 5)}<span class="tplay2">${playIco}</span><div class="pbar"><i></i></div></div><div class="nm">${esc(p.title)}</div><div class="by">♥ ${p.likes} · 💬 ${p.comments.length} · ${ago(p.created)}</div></button>`).join('')}</div>`
      : `<div class="card intro"><p class="mut" style="margin:0;font-size:13px">${u.isMe ? 'No posts yet — post from the Studio or the home feed.' : 'No posts yet.'}</p></div>`}
    <p class="proto">MILITIA STUDIO · BY MELITIA MARIE PRODUCTIONS / I AM</p>`;
  } catch (e) { root.innerHTML = `<div class="card intro"><p style="margin:0">${esc(e.message)}</p></div>`; }
}
let EP = null;
function editProfile() {
  EP = { avatarBlob: null, avatarUrl: null };
  openSheet(`<div class="grab"></div><div class="row" style="justify-content:space-between;margin-bottom:12px"><div class="wm gt" style="font-size:18px">EDIT PROFILE</div><button class="ibtn" data-x="close">${ic('x')}</button></div>
  <div class="row" style="gap:14px;margin-bottom:12px"><div class="pav" style="width:84px;height:84px" id="epAv">${av(A.me)}</div><label class="btn ghost">Change photo<input type="file" id="epFile" accept="image/*" hidden></label></div>
  <div class="aform"><label>Display name<input id="epName" maxlength="40" value="${esc(A.me.displayName)}"></label><label>Bio<textarea id="epBio" maxlength="300" rows="3">${esc(A.me.bio || '')}</textarea></label><div class="aerr" hidden></div>
  <button class="btn gold" data-x="epsave" style="width:100%">Save</button></div>
  <details class="danger"><summary>Delete account</summary><p class="mut" style="font-size:12px">Removes your profile, posts, stories, DMs and saved projects for good.</p><div class="aform"><label>Password<input id="epDelPw" type="password" autocomplete="current-password"></label><button class="btn ghost" data-x="epdelete" style="border-color:#ff6b5a;color:#ffb3a8">Delete my account</button></div></details>`);
}
async function epSave(btn) {
  const errEl = $('#sheet .aerr'); btn.disabled = true; errEl.hidden = true;
  try {
    const body = { displayName: $('#epName').value, bio: $('#epBio').value };
    if (EP.avatarBlob) { btn.textContent = 'Uploading photo…'; body.avatar = await upload(EP.avatarBlob, 'image'); }
    A.me = { ...A.me, ...(await req('PATCH', '/api/me', body)).user }; closeSheet(); toast('Profile saved ✦'); window.dispatchEvent(new HashChangeEvent('hashchange'));
  } catch (e) { errEl.textContent = e.message; errEl.hidden = false; btn.disabled = false; btn.textContent = 'Save'; }
}

/* ---------------- discover ---------------- */
function discoverHTML() {
  return `<div class="wrap screen">
  <div class="hdr"><h1 class="wm gt">DISCOVER</h1></div>
  ${A.checked && !A.online ? offlineNote() : ''}
  <label class="search">${ic('search')}<input id="dq" placeholder="Search artists by name…" autocapitalize="none" autocomplete="off"></label>
  <div class="sec"><h2>Artists</h2></div><div class="artists" id="artists">${A.online ? '<div class="mut" style="font-size:13px">Loading…</div>' : ''}</div>
  <div class="sec"><h2>🔥 Latest drops</h2><a href="#home">Feed</a></div><div class="grid" id="drops">${A.online ? '' : ''}</div>
</div>`;
}
async function loadArtists(q = '') {
  const el = $('#artists'); if (!el) return;
  try { const { users } = await req('GET', '/api/users?q=' + encodeURIComponent(q)); if (!$('#artists')) return;
    el.innerHTML = users.length ? users.map(u => `<div class="artist card"><a href="#profile/${esc(u.username)}">${av(u, 'width:64px;height:64px;border-radius:50%;border:2px solid #D4AF37;margin:0 auto 6px')}</a><b>${esc(u.displayName)}</b><small class="mut">@${esc(u.username)} · ${u.followers} followers</small>${A.me && A.me.username !== u.username ? `<button class="chip ${u.isFollowing ? 'on' : ''}" data-x="follow" data-k="${esc(u.username)}">${u.isFollowing ? 'Following ✓' : 'Follow'}</button>` : ''}</div>`).join('') : '<div class="mut" style="font-size:13px">No artists match.</div>';
  } catch (e) { el.innerHTML = `<div class="mut">${esc(e.message)}</div>`; }
}
async function loadDrops() {
  const el = $('#drops'); if (!el) return;
  try { const { posts } = await req('GET', '/api/feed'); if (!$('#drops')) return; posts.forEach(p => ST.posts.set(p.id, p));
    el.innerHTML = posts.length ? posts.slice(0, 12).map(p => `<button class="tile ptile" style="text-align:left" data-x="play" data-id="${esc(p.id)}" data-post="${esc(p.id)}"><div class="cover">${p.cover ? `<img class="art" src="${esc(mediaUrl(p.cover))}" alt="" loading="lazy" style="object-fit:cover;width:100%;height:100%">` : UI().art(hash(p.id) % 60, hash(p.id) % 5)}<span class="tplay2">${playIco}</span><div class="pbar"><i></i></div></div><div class="nm">${esc(p.title)}</div><div class="by">${esc(p.user.displayName)}${p.bpm ? ' · ' + p.bpm + ' BPM' : ''}</div></button>`).join('') : `<div class="mut" style="font-size:13px">No drops yet.</div>`;
  } catch (e) { el.innerHTML = ''; }
}

/* ---------------- IM ---------------- */
function imHTML(sub) {
  if (A.checked && !A.online) return `<div class="wrap screen"><div class="hdr"><h1 class="wm gt">IM</h1></div>${offlineNote()}</div>`;
  if (A.checked && !A.me) return `<div class="wrap screen" style="max-width:520px"><div class="hdr"><h1 class="wm gt">IM</h1></div><div class="card" style="padding:18px">${authForm('login', 'Log in to message other artists.')}</div></div>`;
  return `<div class="wrap screen">
  <div class="hdr"><h1 class="wm gt">IM</h1><button class="ibtn" data-x="newdm" aria-label="New message">${ic('plus')}</button></div>
  <div class="msgs">
    <div ${sub ? 'class="hide-sm"' : ''}>
      <a href="https://melitiamarie.netlify.app/" target="_blank" rel="noopener" class="card imlink" style="margin-bottom:12px"><span class="mmbtn" style="padding:10px">${ic('link')}</span><div style="flex:1"><b class="gt wm" style="font-size:13px">I AM APP LINK</b><div class="mut" style="font-size:12px;margin-top:3px">Opens your I AM app · releases &amp; NFTs</div></div><span class="badge">Live</span></a>
      <div id="threads"><div class="mut" style="font-size:13px;padding:10px">Loading conversations…</div></div>
    </div>
    ${sub ? `<div class="card convo" id="convo"><div class="head"><a href="#messages" class="ibtn" style="width:34px;height:34px">${ic('back')}</a><div id="chead" style="flex:1"><b>@${esc(sub)}</b></div></div><div class="bubbles" id="bubbles"><div class="mut" style="font-size:13px">Loading…</div></div><form class="compose" onsubmit="return false"><input placeholder="Message…" id="dmin" maxlength="1000" autocomplete="off"><button class="mmbtn" style="padding:11px" data-x="senddm" aria-label="Send">${ic('send')}</button></form></div>`
    : `<div class="card convo hide-sm" style="display:grid;place-items:center;text-align:center;padding:30px"><div><div class="mmbtn" style="width:64px;height:64px;justify-content:center;border-radius:20px;margin:0 auto 14px">${ic('msg')}</div><b class="wm gt">YOUR IM INBOX</b><p class="mut" style="font-size:13px">Pick a conversation, or tap + to message an artist.</p></div></div>`}
  </div></div>`;
}
async function loadThreads() {
  const el = $('#threads'); if (!el) return;
  try { const { threads } = await req('GET', '/api/dm'); if (!$('#threads')) return; A.unread = threads.reduce((a, t) => a + t.unread, 0); document.body.classList.toggle('has-unread', A.unread > 0);
    el.innerHTML = threads.length ? threads.map(t => `<a href="#chat/${esc(t.user.username)}" class="thread ${ST.sub === t.user.username ? 'on' : ''}">${av(t.user)}<div class="i"><b>${esc(t.user.displayName)}<small>${ago(t.last.created)}</small></b><p>${t.last.from === 'me' ? 'You: ' : ''}${esc(t.last.text)}</p></div>${t.unread && ST.sub !== t.user.username ? `<span class="unread">${t.unread}</span>` : ''}</a>`).join('') : `<div class="card" style="padding:16px"><p class="mut" style="font-size:13px;margin:0 0 10px">No conversations yet.</p><button class="btn gold" data-x="newdm">Message an artist</button></div>`;
  } catch (e) { el.innerHTML = `<div class="mut">${esc(e.message)}</div>`; }
}
async function loadChat(username, initial) {
  const bub = $('#bubbles'); if (!bub || !ST.chat || ST.chat.user !== username) return;
  try {
    const r = await req('GET', `/api/dm/${encodeURIComponent(username)}?since=${ST.chat.since}`); if (!$('#bubbles') || ST.chat.user !== username) return;
    if (initial) { $('#chead').innerHTML = `<a href="#profile/${esc(r.user.username)}" class="row" style="gap:10px">${av(r.user, 'width:42px;height:42px;border-radius:50%')}<div><b>${esc(r.user.displayName)}</b><div class="mut" style="font-size:11px">@${esc(r.user.username)}</div></div></a>`; bub.innerHTML = r.msgs.length ? '' : `<div class="mut" style="font-size:13px;text-align:center">Say what’s up 👑</div>`; }
    let got = 0;
    r.msgs.forEach(m => { if (ST.chat.seen.has(m.id)) return; got++; ST.chat.seen.add(m.id); if (bub.querySelector('.mut')) bub.innerHTML = ''; const b = document.createElement('div'); b.className = 'bub' + (m.mine ? ' me' : ''); b.textContent = m.text; b.title = new Date(m.created).toLocaleString(); bub.appendChild(b); ST.chat.since = Math.max(ST.chat.since, m.created); });
    if (r.msgs.length) bub.scrollTop = bub.scrollHeight;
    ST.chat.delay = got ? 4000 : Math.min(20000, Math.round((ST.chat.delay || 4000) * 1.4));
  } catch (e) { if (initial) bub.innerHTML = `<div class="mut">${esc(e.message)}</div>`; }
}
async function sendDM() {
  const i = $('#dmin'); if (!i || !i.value.trim() || !ST.chat) return; const text = i.value; i.value = '';
  try { await req('POST', `/api/dm/${encodeURIComponent(ST.chat.user)}`, { text }); ST.chat.delay = 4000; await loadChat(ST.chat.user); loadThreads(); } catch (e) { toast(e.message); i.value = text; }
}
function newDM() {
  openSheet(`<div class="grab"></div><div class="row" style="justify-content:space-between;margin-bottom:12px"><div class="wm gt" style="font-size:18px">NEW MESSAGE</div><button class="ibtn" data-x="close">${ic('x')}</button></div><label class="search">${ic('search')}<input id="dmq" placeholder="Search artists…" autocapitalize="none" autocomplete="off"></label><div id="dmres" style="margin-top:10px"></div>`);
  const run = async () => { const q = ($('#dmq') || {}).value || ''; try { const { users } = await req('GET', '/api/users?q=' + encodeURIComponent(q)); const el = $('#dmres'); if (el) el.innerHTML = users.filter(u => !A.me || u.username !== A.me.username).map(u => `<a class="thread" href="#chat/${esc(u.username)}" data-x="close">${av(u)}<div class="i"><b>${esc(u.displayName)}</b><p>@${esc(u.username)}</p></div></a>`).join('') || '<p class="mut">No one found.</p>'; } catch (e) {} };
  run(); let t; $('#dmq').addEventListener('input', () => { clearTimeout(t); t = setTimeout(run, 250); });
}
async function pollUnread() {
  clearInterval(A.unreadT); if (!A.me) return;
  const f = async () => { if (!A.me || document.hidden) return; try { const { threads } = await req('GET', '/api/dm'); A.unread = threads.reduce((a, t) => a + t.unread, 0); document.body.classList.toggle('has-unread', A.unread > 0); } catch (e) {} };
  f(); A.unreadT = setInterval(f, 90000);   // Vercel Blob Hobby is metered: keep background polling slow
}

/* ---------------- events ---------------- */
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-x]'); if (!el) return;
  const x = el.dataset.x, id = el.dataset.id, k = el.dataset.k;
  if (el.tagName === 'BUTTON' || el.getAttribute('href') === 'javascript:void 0') e.preventDefault();
  switch (x) {
    case 'close': closeSheet(); break;
    case 'login': authSheet('login'); break;
    case 'authmode': { const host = el.closest('.authbox'); host.outerHTML = authForm(k); break; }
    case 'authgo': authGo(el); break;
    case 'logout': logout(); break;
    case 'compose': compose(); break;
    case 'cmpkind': CMP.kind = k; CMP.title = $('#cmpTitle').value; CMP.caption = $('#cmpCap').value; renderCompose(); break;
    case 'cmpgo': composeGo(el); break;
    case 'feedtab': ST.feedTab = k; $$('[data-x="feedtab"]').forEach(c => c.classList.toggle('on', c === el)); loadFeed(); break;
    case 'play': { const p = ST.posts.get(id); if (p) playKey(p.id, p.audio, setPlayUI(p.id)); break; }
    case 'like': {
      if (!A.me) { authSheet('login', 'Log in to like tracks'); break; }
      const p = ST.posts.get(id); if (!p) break; p.liked = !p.liked; p.likes += p.liked ? 1 : -1; refreshCard(p);
      try { const r = await req('POST', `/api/posts/${id}/like`, {}); p.liked = r.liked; p.likes = r.likes; refreshCard(p); } catch (er) { p.liked = !p.liked; p.likes += p.liked ? 1 : -1; refreshCard(p); toast(er.message); }
      break;
    }
    case 'comments': commentsSheet(id); break;
    case 'sendcmt': { const i = $('#cmtin'); if (!i || !i.value.trim()) break; el.disabled = true; try { const r = await req('POST', `/api/posts/${id}/comments`, { text: i.value }); refreshCard(r.post); commentsSheet(id); } catch (er) { toast(er.message); el.disabled = false; } break; }
    case 'delcmt': try { await req('DELETE', `/api/posts/${id}/comments/${k}`); const p = ST.posts.get(id); p.comments = p.comments.filter(c => c.id !== k); refreshCard(p); commentsSheet(id); } catch (er) { toast(er.message); } break;
    case 'share': { const p = ST.posts.get(id); const url = location.origin + location.pathname + '#profile/' + (p ? p.user.username : ''); if (navigator.share) navigator.share({ title: p ? p.title : 'Militia Studio', text: (p ? p.title + ' by ' + p.user.displayName : '') + ' — on Militia Studio', url }).catch(() => {}); else { try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch (er) { toast(url); } } break; }
    case 'postmenu': openSheet(`<div class="grab"></div><div class="menu"><button class="btn ghost" data-x="delpost" data-id="${esc(id)}" style="border-color:#ff6b5a;color:#ffb3a8">Delete this post</button><button class="btn ghost" data-x="close">Cancel</button></div>`); break;
    case 'delpost': if (confirm('Delete this post for good?')) { try { await req('DELETE', '/api/posts/' + id); closeSheet(); toast('Post deleted'); $$(`[data-post="${CSS.escape(id)}"]`).forEach(n => n.remove()); } catch (er) { toast(er.message); } } break;
    case 'follow': {
      if (!A.me) { authSheet('login', 'Log in to follow artists'); break; }
      el.disabled = true; try { const r = await req('POST', `/api/users/${encodeURIComponent(k)}/follow`, {}); el.textContent = r.following ? 'Following ✓' : 'Follow'; el.classList.toggle('on', r.following); if (el.classList.contains('btn')) { el.classList.toggle('gold', !r.following); el.classList.toggle('ghost', r.following); } const n = $('#folN'); if (n) n.textContent = r.followers; } catch (er) { toast(er.message); } el.disabled = false; break;
    }
    case 'addstory': storyComposer(); break;
    case 'viewstory': viewStories(k); break;
    case 'svnext': nextStory(); break;
    case 'svprev': prevStory(); break;
    case 'svclose': closeStory(); break;
    case 'delstory': if (confirm('Delete this story?')) { try { await req('DELETE', '/api/stories/' + k); closeStory(); await loadStories(); toast('Story deleted'); } catch (er) { toast(er.message); } } break;
    case 'stgo': storyGo(el); break;
    case 'editprofile': editProfile(); break;
    case 'epsave': epSave(el); break;
    case 'epdelete': { const pw = $('#epDelPw').value; if (!pw) { toast('Enter your password'); break; } if (!confirm('Really delete your account and everything in it?')) break; try { await req('DELETE', '/api/me', { password: pw }); A.me = null; closeSheet(); document.body.classList.remove('authed'); toast('Account deleted'); location.hash = '#home'; } catch (er) { toast(er.message); } break; }
    case 'newdm': newDM(); break;
    case 'openproj': location.hash = '#studio'; setTimeout(() => window.Studio.cloudLoad(k), 60); break;
    case 'senddm': sendDM(); break;
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { if (e.target.id === 'dmin') { e.preventDefault(); sendDM(); } else if (e.target.id === 'cmtin') { e.preventDefault(); const b = $('[data-x="sendcmt"]'); if (b) b.click(); } else if (e.target.closest && e.target.closest('.aform[data-mode]') && e.target.tagName === 'INPUT') { e.preventDefault(); const b = $('[data-x="authgo"]', e.target.closest('form')); if (b) b.click(); } } if (e.key === 'Escape' && SV) closeStory(); if (SV && e.key === 'ArrowRight') nextStory(); if (SV && e.key === 'ArrowLeft') prevStory(); });
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.id === 'cmpAudio' && t.files[0]) { const f = t.files[0]; if (f.size > 30 * MB) { toast('Audio max 30 MB'); return; } CMP.file = f; CMP.fromStudio = false; CMP.title = $('#cmpTitle').value || f.name.replace(/\.[^.]+$/, '').slice(0, 80); CMP.caption = $('#cmpCap').value; CMP.dur = await audioDuration(f); renderCompose(); }
  if (t.id === 'cmpCover' && t.files[0]) { try { CMP.cover = await compressImage(t.files[0], 1000); if (CMP.coverUrl) URL.revokeObjectURL(CMP.coverUrl); CMP.coverUrl = URL.createObjectURL(CMP.cover); CMP.title = $('#cmpTitle').value; CMP.caption = $('#cmpCap').value; renderCompose(); } catch (er) { toast(er.message); } }
  if (t.id === 'stImg' && t.files[0]) { try { STC.file = await compressImage(t.files[0], 1280, 0.82); STC.kind = 'image'; STC.url = URL.createObjectURL(STC.file); renderStoryComposer(); } catch (er) { toast(er.message); } }
  if (t.id === 'stAud' && t.files[0]) { const f = t.files[0]; if (f.size > 3 * MB) { toast('Story audio must be under 3 MB'); return; } STC.file = f; STC.kind = 'audio'; renderStoryComposer(); }
  if (t.id === 'epFile' && t.files[0]) { try { EP.avatarBlob = await compressImage(t.files[0], 320, 0.85); const u = URL.createObjectURL(EP.avatarBlob); $('#epAv').innerHTML = `<img class="av" src="${u}" style="object-fit:cover;width:100%;height:100%;border-radius:50%">`; } catch (er) { toast(er.message); } }
});
document.addEventListener('input', e => { if (e.target.id === 'dq') { clearTimeout(ST.dqT); ST.dqT = setTimeout(() => loadArtists(e.target.value), 250); } });
document.addEventListener('visibilitychange', () => { if (document.hidden) stopPlayer(); });

async function loadRecentProjects() {
  const el = $('#recentProj'); if (!el) return;
  try { const { projects } = await req('GET', '/api/projects'); if (!$('#recentProj')) return;
    el.innerHTML = projects.length ? projects.slice(0, 6).map(p => `<button class="recent card" data-x="openproj" data-k="${esc(p.id)}" style="text-align:left"><div style="width:58px;flex:none">${UI().cover(hash(p.id) % 60)}</div><div style="min-width:0"><b style="font-size:14px">${esc(p.name)}</b><div class="mut" style="font-size:12px;margin-top:3px">${p.tracks} tracks · ${p.bpm} BPM · ${ago(p.updated)}</div></div></button>`).join('') : `<div class="mut" style="font-size:13px">No saved projects yet — open the Studio and tap the cloud button to save one.</div>`;
  } catch (e) {}
}
/* ---------------- router hooks ---------------- */
window.Social = {
  init, compose, homeHTML, discoverHTML, profileHTML, imHTML, ready: () => A.checked,
  mount(r, sub) {
    clearPolls(); ST.mounted = r; ST.sub = sub || null; ST.chat = null;
    if (!A.online) return;
    if (r === 'home') { loadStories(); loadFeed(); ST.polls.push(setInterval(() => { if (!document.hidden) loadStories(); }, 120000)); }
    if (r === 'discover') { loadArtists(''); loadDrops(); }
    if (r === 'create' && A.me) loadRecentProjects();
    if (r === 'profile') loadProfile(sub);
    if ((r === 'messages' || r === 'chat') && A.me) {
      loadThreads(); ST.polls.push(setInterval(() => { if (!document.hidden) loadThreads(); }, 30000));
      if (sub) { ST.chat = { user: sub, since: 0, seen: new Set() }; loadChat(sub, true); chatPoll(sub); setTimeout(() => { const i = $('#dmin'); if (i && matchMedia('(min-width:780px)').matches) i.focus(); }, 50); }
    }
  },
  unmount() { clearPolls(); stopPlayer(); if (SV) closeStory(); ST.chat = null; },
  _debug: { A, ST, req, upload, fetchMedia },
};
})();
