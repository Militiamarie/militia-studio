/* ============================================================================
   MILITIA STUDIO — Phase 3a: Personal Sample Vault + "From My Sounds" beat builder.
   100% client-side and free: IndexedDB storage, Web Audio decoding, and the
   estimate-only analysis in vault-dsp.js (BPM / key / type are ESTIMATES — every
   value can be corrected by the user and the correction is what gets used).
   The beat builder only ever uses the user's own uploaded samples.
   ============================================================================ */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const D = window.VaultDSP;
const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const toast = t => { const e = $('#toast'); if (!e) return; e.textContent = t; e.classList.add('on'); clearTimeout(e._t); e._t = setTimeout(() => e.classList.remove('on'), 2600); };
const yieldUI = () => new Promise(r => setTimeout(r, 0));
const SR = 44100;
const KEYS_ALL = [...D.KEYS.map(k => k + 'm'), ...D.KEYS];
const pretty = k => k ? String(k).replace('#', '♯') : '—';
const TAGS = [['drum loop', 'Drum loop'], ['melody', 'Melody'], ['vocal', 'Vocal'], ['fx', 'FX'], ['one-shot:kick', 'One-shot · kick'], ['one-shot:snare', 'One-shot · snare'], ['one-shot:clap', 'One-shot · clap'], ['one-shot:hat', 'One-shot · hat'], ['one-shot:perc', 'One-shot · perc'], ['one-shot:808', 'One-shot · 808'], ['one-shot:note', 'One-shot · note']];
const FILTERS = [['all', 'All'], ['drum loop', 'Drum loops'], ['melody', 'Melodies'], ['one-shot', 'One-shots'], ['vocal', 'Vocals'], ['fx', 'FX']];
const VIBES = [['trap', 'Trap'], ['boombap', 'Boom Bap'], ['westcoast', 'West Coast'], ['drill', 'Drill'], ['lofi', 'Lo-Fi / Chill']];
const MOODS = ['Dark', 'Hard', 'Emotional', 'Bouncy'];

/* Phase 3b hook — a paid text-to-music API (behind a serverless proxy) plugs in here later.
   Leave null: the "Describe a Song" tab stays a labelled concept until it is wired. */
window.MilitiaAI = window.MilitiaAI || { textToMusic: null, provider: null };

/* ---------------- IndexedDB ---------------- */
const DBN = 'militia-studio', DBV = 1;
let dbP = null;
function db() {
  if (!dbP) dbP = new Promise((res, rej) => {
    const r = indexedDB.open(DBN, DBV);
    r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('samples')) d.createObjectStore('samples', { keyPath: 'id' }); if (!d.objectStoreNames.contains('audio')) d.createObjectStore('audio', { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbP;
}
const tx = async (store, mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, mode), s = t.objectStore(store); let out; const r = fn(s); if (r) r.onsuccess = () => { out = r.result; }; t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); };
const dbAll = () => tx('samples', 'readonly', s => s.getAll());
const dbPut = rec => tx('samples', 'readwrite', s => s.put(rec));
const dbAudio = id => tx('audio', 'readonly', s => s.get(id));
async function dbAdd(rec, data) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(['samples', 'audio'], 'readwrite'); t.objectStore('samples').put(rec); t.objectStore('audio').put({ id: rec.id, data }); t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Storage full?')); }); }
async function dbDel(id) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(['samples', 'audio'], 'readwrite'); t.objectStore('samples').delete(id); t.objectStore('audio').delete(id); t.oncomplete = res; t.onerror = () => rej(t.error); }); }

/* ---------------- state ---------------- */
const V = { list: [], loaded: false, filter: 'all', mounted: null, bufs: new Map(), preview: null, busy: false };
const eff = r => {
  const u = r.user || {}, tag = u.tag || r.tag, sub = u.sub != null ? u.sub : r.sub;
  return { bpm: u.bpm != null ? u.bpm : r.bpm, key: u.key !== undefined ? u.key : r.key, tag, sub, edited: { bpm: u.bpm != null, key: u.key !== undefined, tag: !!u.tag } };
};
async function load() { if (V.loaded) return V.list; try { V.list = (await dbAll()) || []; } catch (e) { console.warn('vault', e); V.list = []; } V.list.sort((a, b) => b.created - a.created); V.loaded = true; saveProfile(); return V.list; }

function decode(ab) {
  return new Promise((res, rej) => {
    let c; try { c = new OAC(1, 1, SR); } catch (e) { try { c = new OAC(1, SR, SR); } catch (e2) { return rej(e2); } }
    const p = c.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej);
  });
}
async function getBuf(rec) {
  if (V.bufs.has(rec.id)) return V.bufs.get(rec.id);
  const a = await dbAudio(rec.id); if (!a) throw new Error('Audio missing for ' + rec.name);
  const b = await decode(a.data.slice(0)); V.bufs.set(rec.id, b); return b;
}
const chsOf = b => Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i));

/* ---------------- upload + analysis ---------------- */
const OK_EXT = /\.(wav|wave|mp3|m4a|aac|aif|aiff|caf|ogg|flac|mp4)$/i;
async function addFiles(files) {
  files = [...files].filter(f => OK_EXT.test(f.name) || /^audio\//.test(f.type));
  if (!files.length) { toast('Pick WAV, MP3 or M4A audio files'); return; }
  if (V.busy) { toast('Still analyzing — one moment'); return; }
  V.busy = true; let ok = 0;
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) {}
  for (let i = 0; i < files.length; i++) {
    const f = files[i]; progress(`Analyzing ${i + 1}/${files.length} · ${f.name}`);
    try {
      if (f.size > 60 * 1024 * 1024) throw new Error('over 60 MB');
      const data = await f.arrayBuffer();
      const buf = await decode(data.slice(0));
      if (buf.duration > 600) throw new Error('longer than 10 minutes');
      await yieldUI();
      const chs = chsOf(buf), a = D.analyze(chs, buf.sampleRate, f.name);
      const rec = {
        id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        name: f.name.replace(/\.[^.]+$/, '').slice(0, 60), file: f.name, mime: f.type || '', size: f.size, created: Date.now(),
        dur: a.dur, sr: buf.sampleRate, ch: a.ch, bpm: a.bpm, bpmConf: a.bpmConf, key: a.key, keyMode: a.keyMode, keyConf: a.keyConf, note: a.note || null,
        tag: a.tag, sub: a.sub || '', percussive: a.percussive, f0: a.f0 || null, peakDb: a.peakDb, rmsDb: a.rmsDb,
        onsets: (a.onsets || []).slice(0, 512).map(t => Math.round(t * 1e4) / 1e4), peaks: D.peaks(chs, 160), user: {},
      };
      await dbAdd(rec, data); V.bufs.set(rec.id, buf); V.list.unshift(rec); ok++;
      if (V.mounted === 'sounds') renderGrid();
    } catch (e) { console.warn('upload', f.name, e); toast(`Couldn't add ${f.name}: ${e && e.message || 'unsupported audio'}`); }
    await yieldUI();
  }
  V.busy = false; progress(''); saveProfile(); refresh();
  if (ok) toast(`${ok} sound${ok > 1 ? 's' : ''} added to your vault`);
}
function progress(t) { const p = $('#vaultProg'); if (!p) return; p.textContent = t; p.classList.toggle('hide', !t); }

/* ---------------- style profile ---------------- */
const PKEY = 'militia-style-v1';
function computeProfile(list) {
  const L = list.map(eff), n = list.length;
  const tags = { 'drum loop': 0, melody: 0, 'one-shot': 0, vocal: 0, fx: 0 }; L.forEach(e => { tags[e.tag] = (tags[e.tag] || 0) + 1; });
  const bpms = L.filter(e => e.bpm && e.tag !== 'one-shot').map(e => +e.bpm).sort((a, b) => a - b);
  const q = p => bpms.length ? bpms[Math.min(bpms.length - 1, Math.floor(p * bpms.length))] : null;
  const kc = {}; list.forEach((r, i) => { const e = L[i]; if (!e.key || e.tag === 'drum loop' || e.tag === 'fx' || (e.tag === 'one-shot' && e.sub !== 'note')) return; kc[e.key] = (kc[e.key] || 0) + (e.edited.key ? 2 : 1); });
  const keys = Object.entries(kc).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]);
  const perc = n ? list.filter(r => r.percussive).length / n : 0;
  const med = bpms.length ? Math.round(D.median(bpms)) : null;
  let genre = 'Add loops to learn your sound', vibe = 'westcoast';
  if (med) {
    if (med < 75) { genre = 'Lo-Fi · Soul'; vibe = 'lofi'; }
    else if (med < 100) { genre = tags['drum loop'] > tags.melody && perc > 0.5 ? 'Boom Bap' : 'West Coast · Boom Bap'; vibe = tags['drum loop'] > tags.melody && perc > 0.5 ? 'boombap' : 'westcoast'; }
    else if (med < 125) { genre = 'Bounce · R&B'; vibe = 'westcoast'; }
    else { genre = med >= 138 && perc >= 0.4 ? 'Drill · Trap' : 'Trap'; vibe = 'trap'; }
  }
  return { n, tags, bpmMed: med, bpmLo: q(0.1), bpmHi: q(0.9), keys, perc, genre, vibe, updated: Date.now() };
}
let PROF = (() => { try { return JSON.parse(localStorage.getItem(PKEY)) || null; } catch (e) { return null; } })();
function saveProfile() { PROF = computeProfile(V.list); try { localStorage.setItem(PKEY, JSON.stringify(PROF)); } catch (e) {} const c = $('#styleCard'); if (c) c.outerHTML = styleCard(); }
function styleCard(compact) {
  const p = PROF || computeProfile([]);
  const bar = (l, v, tot) => `<div class="stbar"><span>${l}</span><i><b style="width:${tot ? Math.round(v / tot * 100) : 0}%"></b></i><em>${v}</em></div>`;
  return `<div class="card stylecard" id="styleCard"><div class="row" style="justify-content:space-between;margin-bottom:10px"><b class="wm gt" style="font-size:13px">YOUR STYLE</b><span class="badge">${p.n ? 'Learned from ' + p.n + ' sound' + (p.n > 1 ? 's' : '') : 'Empty vault'}</span></div>
  ${p.n ? `<div class="stgrid"><div><span>SOUND</span><b class="gt">${esc(p.genre)}</b></div><div><span>TEMPO</span><b>${p.bpmMed ? (p.bpmLo !== p.bpmHi ? p.bpmLo + '–' + p.bpmHi : p.bpmMed) + ' BPM' : '—'}</b></div><div><span>KEYS</span><b>${p.keys.length ? p.keys.map(pretty).join(' · ') : '—'}</b></div><div><span>DRUMS / TONAL</span><b>${Math.round(p.perc * 100)}% / ${100 - Math.round(p.perc * 100)}%</b></div></div>
  ${compact ? '' : `<div class="stbars">${[['Drum loops', 'drum loop'], ['Melodies', 'melody'], ['One-shots', 'one-shot'], ['Vocals', 'vocal'], ['FX', 'fx']].map(([l, k]) => bar(l, p.tags[k] || 0, p.n)).join('')}</div>`}
  <div class="mut" style="font-size:11px;margin-top:8px">Estimated from your uploads · updates every time you add or edit a sound · sets the beat builder's defaults</div>`
  : `<div class="mut" style="font-size:13px">Upload your drum loops, melodies, one-shots and vocals — the vault learns your tempo, keys and sound from them.</div>`}</div>`;
}

/* ---------------- vault screen ---------------- */
function soundsHTML() {
  return `<div class="wrap screen" style="max-width:1100px">
  <div class="hdr"><div class="row"><a href="#create" class="ibtn"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></a><div><h1 class="wm gt" style="font-size:20px">MY SOUNDS</h1><div class="mut" style="font-size:12px;margin-top:3px">Your personal sample vault · saved on this device</div></div></div><a href="#ai/mine" class="btn gold vbtn">✦ Build a beat</a></div>
  ${styleCard()}
  <label class="card drop" id="vdrop"><input type="file" id="vfile" accept="audio/*,.wav,.mp3,.m4a,.aif,.aiff" multiple hidden>
    <span class="dz-ic"><svg viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5M4 20h16"/></svg></span><b>Drop WAV · MP3 · M4A here</b><span class="mut">or tap to upload from Files — drum loops, melodies, one-shots, vocals, FX</span></label>
  <div id="vaultProg" class="engbanner msg hide" style="margin-top:10px"></div>
  <div class="chips" style="margin:16px 0 12px" id="vfilters">${FILTERS.map(([k, l]) => `<button class="chip ${V.filter === k ? 'on' : ''}" data-v="filter" data-k="${k}">${l}</button>`).join('')}</div>
  <div class="vgrid" id="vgrid"></div>
  <div class="notice blk" style="margin-top:16px">✦ BPM, key and type are automatic <b>estimates</b> (onset autocorrelation + chroma key profiles, all on your device). Tap any value to fix it — the beat builder uses your corrections. Sounds stay in this browser's storage; on iPad, add Militia Studio to your Home Screen so Safari keeps them.</div>
</div>`;
}
function sampleCard(r) {
  const e = eff(r), one = e.tag === 'one-shot', tagv = one ? 'one-shot:' + (e.sub || 'perc') : e.tag;
  const showKey = !(e.tag === 'drum loop' && !e.edited.key) && !(one && !e.key);
  const dur = r.dur < 10 ? r.dur.toFixed(2) + 's' : Math.floor(r.dur / 60) + ':' + String(Math.round(r.dur % 60)).padStart(2, '0');
  const playing = V.preview && V.preview.id === r.id;
  return `<div class="card scard ${playing ? 'playing' : ''}" data-id="${r.id}">
  <div class="row" style="gap:10px;align-items:center"><button class="splay" data-v="play" aria-label="Preview">${playing ? '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>'}</button>
    <div style="min-width:0;flex:1"><button class="sname" data-v="rename" title="Rename">${esc(r.name)} <small>✎</small></button><div class="mut" style="font-size:11px">${dur} · ${r.percussive ? 'percussive' : 'tonal'} · ${r.rmsDb > -90 ? r.rmsDb.toFixed(1) + ' dB RMS' : 'silent'} · pk ${r.peakDb.toFixed(1)}</div></div>
    <button class="sdel" data-v="del" aria-label="Delete">✕</button></div>
  <canvas class="swave" data-wave="${r.id}"></canvas>
  <div class="smeta">
    ${one ? '' : `<span class="kv2"><button data-v="bpm" title="Tap to correct">${e.bpm ? e.bpm : '—'}<small>BPM${e.edited.bpm ? ' ✓' : ' est.'}</small></button><button class="mini" data-v="half" title="Half">½</button><button class="mini" data-v="dbl" title="Double">×2</button></span>`}
    ${showKey || e.tag !== 'drum loop' ? `<span class="kv2"><button data-v="key" title="Tap to correct">${one ? (r.note ? pretty(r.note) : '—') : pretty(e.key)}<small>${one ? 'NOTE' : 'KEY'}${e.edited.key ? ' ✓' : ' est.'}</small></button></span>` : `<span class="kv2"><button data-v="key" title="Drum loops: key not used">—<small>KEY · drums</small></button></span>`}
    <select class="stag" data-v="tag" aria-label="Type">${TAGS.map(([k, l]) => `<option value="${k}" ${k === tagv ? 'selected' : ''}>${l}</option>`).join('')}</select>
  </div></div>`;
}
function renderGrid() {
  const g = $('#vgrid'); if (!g) return;
  const L = V.list.filter(r => V.filter === 'all' || eff(r).tag === V.filter);
  g.innerHTML = L.length ? L.map(sampleCard).join('') : `<div class="card vempty"><b class="gt wm" style="font-size:13px">${V.list.length ? 'NOTHING IN THIS FILTER' : 'YOUR VAULT IS EMPTY'}</b><p class="mut" style="font-size:13px;margin:6px 0 0">${V.list.length ? 'Try another filter.' : 'Upload a few loops and one-shots above. Everything is analyzed right here on your iPad — nothing is uploaded to a server.'}</p></div>`;
  drawWaves(g);
}
function drawWaves(root) {
  $$('canvas[data-wave]', root).forEach(cv => {
    const r = V.list.find(x => x.id === cv.dataset.wave); if (!r || !r.peaks) return;
    const b = cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.max(10, Math.round(b.width * dpr)), H = Math.max(10, Math.round(b.height * dpr));
    cv.width = W; cv.height = H; const g = cv.getContext('2d'), gr = g.createLinearGradient(0, 0, W, H);
    gr.addColorStop(0, '#D4AF37'); gr.addColorStop(0.5, '#F4C430'); gr.addColorStop(1, '#BF953F'); g.fillStyle = gr; g.shadowColor = 'rgba(244,196,48,.5)'; g.shadowBlur = 3 * dpr;
    const n = r.peaks.length, bw = Math.max(1, Math.round(1.6 * dpr)), gap = Math.max(1, Math.round(dpr));
    for (let x = 0; x < W; x += bw + gap) { const a = Math.floor(x / W * n), c = Math.max(a + 1, Math.floor((x + bw + gap) / W * n)); let m = 0; for (let i = a; i < c && i < n; i++) m = Math.max(m, r.peaks[i]); const h = Math.max(1, m * H * 0.9); g.fillRect(x, (H - h) / 2, bw, h); }
  });
}
function refresh() { if (V.mounted === 'sounds') { renderGrid(); } if (V.mounted === 'ai') renderBuilder(); }

/* ---------------- preview playback (through the Studio's AudioContext) ---------------- */
function stopPreview() { const p = V.preview; V.preview = null; if (p) { (p.srcs || []).forEach(s => { try { s.stop(); } catch (e) {} }); } }
async function previewSample(r) {
  const was = V.preview && V.preview.id === r.id; stopPreview(); if (was) { renderGrid(); return; }
  const ctxP = window.Studio.ensureCtx();           // creates/resumes the context synchronously inside the tap (iOS)
  try {
    const [c, buf] = await Promise.all([ctxP, getBuf(r)]);
    const s = c.createBufferSource(), g = c.createGain(); s.buffer = buf; g.gain.value = 0.9; s.connect(g); g.connect(c.destination);
    const loop = eff(r).tag !== 'one-shot'; if (loop) { s.loop = true; }
    s.onended = () => { if (V.preview && V.preview.srcs[0] === s) { V.preview = null; renderGrid(); } };
    s.start(); V.preview = { id: r.id, srcs: [s] }; renderGrid();
  } catch (e) { console.warn(e); toast('Could not play this sound'); }
}

/* ---------------- builder ---------------- */
const B = { bpm: null, key: 'auto', bars: 8, vibe: null, moods: new Set(), seed: 1, last: null, busy: false, touched: false };
function builderDefaults() {
  const p = PROF || computeProfile(V.list);
  if (!B.touched) { B.bpm = p.bpmMed || 92; B.vibe = p.vibe || 'westcoast'; B.key = 'auto'; }
  if (!B.vibe) B.vibe = 'westcoast'; if (!B.bpm) B.bpm = 92;
}
const resolveKey = () => { if (B.key !== 'auto') return B.key; const p = PROF || {}; return (p.keys && p.keys[0]) || 'F#m'; };
function aiTabs(on) {
  return `<div class="aitabs"><a href="#ai/mine" class="${on === 'mine' ? 'on' : ''}">✦ From My Sounds <span class="badge new">Works now</span></a><a href="#ai/song" class="${on === 'song' ? 'on' : ''}">✎ Describe a Song <span class="badge">Coming soon</span></a></div>`;
}
function aiMineHTML() {
  builderDefaults();
  return `<div class="wrap screen" style="max-width:860px">
  <div class="hdr"><div class="row"><a href="#create" class="ibtn"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></a><h1 class="wm gt" style="font-size:20px">AI GENERATE</h1></div><a href="#sounds" class="btn ghost vbtn">My Sounds</a></div>
  ${aiTabs('mine')}
  <div id="builder"></div>
</div>`;
}
function pool() {
  const by = { drum: [], melody: [], vocal: [], fx: [], kick: [], snare: [], clap: [], hat: [], perc: [], '808': [], note: [] };
  V.list.forEach(r => { const e = eff(r); if (e.tag === 'drum loop') by.drum.push(r); else if (e.tag === 'melody') by.melody.push(r); else if (e.tag === 'vocal') by.vocal.push(r); else if (e.tag === 'fx') by.fx.push(r); else if (e.tag === 'one-shot') (by[e.sub] || by.perc).push(r); });
  return by;
}
function renderBuilder() {
  const host = $('#builder'); if (!host) return; builderDefaults();
  const pl = pool(), n = V.list.length;
  const usable = pl.drum.length + pl.melody.length + pl.kick.length + pl.snare.length + pl.clap.length + pl.hat.length + pl['808'].length + pl.note.length + pl.vocal.length;
  const cnt = [['drum loop', pl.drum.length], ['melody', pl.melody.length], ['kick', pl.kick.length], ['snare/clap', pl.snare.length + pl.clap.length], ['hat', pl.hat.length], ['808', pl['808'].length], ['vocal', pl.vocal.length], ['fx', pl.fx.length]].filter(x => x[1]);
  host.innerHTML = `${styleCard(true)}
  ${!n || !usable ? `<div class="card vempty" style="margin-top:12px"><b class="gt wm" style="font-size:13px">ADD YOUR SOUNDS FIRST</b><p class="mut" style="font-size:13px;margin:6px 0 12px">The builder only uses samples from your vault — upload drum loops, melodies, one-shots (kick, snare, hat, 808) or vocals.</p><a href="#sounds" class="btn gold">Open My Sounds</a></div>` : `
  <div class="card bform">
    <div class="bf"><span>BPM</span><div class="row stepper"><button data-v="bpm-" aria-label="Slower">−</button><input id="bbpm" type="number" inputmode="numeric" min="50" max="200" value="${B.bpm}"><button data-v="bpm+" aria-label="Faster">+</button></div></div>
    <div class="bf"><span>KEY</span><select id="bkey"><option value="auto" ${B.key === 'auto' ? 'selected' : ''}>Auto · ${pretty(resolveKey())}</option>${KEYS_ALL.map(k => `<option value="${k}" ${B.key === k ? 'selected' : ''}>${pretty(k)}${k.endsWith('m') ? ' minor' : ' major'}</option>`).join('')}</select></div>
    <div class="bf"><span>BARS</span><div class="chips">${[4, 8, 16].map(b => `<button class="chip ${B.bars === b ? 'on' : ''}" data-v="bars" data-k="${b}">${b}</button>`).join('')}</div></div>
  </div>
  <div class="sec"><h2>Vibe</h2></div><div class="chips">${VIBES.map(([k, l]) => `<button class="chip ${B.vibe === k ? 'on' : ''}" data-v="vibe" data-k="${k}">${l}</button>`).join('')}</div>
  <div class="sec"><h2>Mood</h2></div><div class="chips">${MOODS.map(m => `<button class="chip ${B.moods.has(m) ? 'on' : ''}" data-v="mood" data-k="${m}">${m}</button>`).join('')}</div>
  <div class="mut" style="font-size:12px;margin:14px 2px 0">Using your vault: ${cnt.map(([l, c]) => `<b class="gt">${c}</b> ${l}`).join(' · ')}</div>
  <div class="row bbtns"><button class="btn gold gen" data-v="build" ${B.busy ? 'disabled' : ''}>✦ BUILD MY BEAT</button><button class="btn ghost" data-v="regen" ${B.busy || !B.last ? 'disabled' : ''}>⟲ Regenerate</button><button class="btn ghost" data-v="surprise" ${B.busy ? 'disabled' : ''}>🎲 Surprise me</button></div>
  <div id="bout"></div>`}
  <div class="notice blk" style="margin-top:14px">✦ Built 100% from <b>your own samples</b>, on this device: loops are time-stretched (beat-slicing for drums, WSOLA for melodic loops) and pitch-shifted into the key, one-shots are sequenced into patterns for the vibe, and an arrangement is laid out. No outside AI service is used.</div>`;
  if (B.lastHTML) { const o = $('#bout'); if (o) o.innerHTML = B.lastHTML; }
}

/* ---- tiny seeded RNG so Regenerate is reproducible per seed ---- */
const mulberry = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const midiHz = m => 440 * Math.pow(2, (m - 69) / 12);
const PATS = {
  trap: { k: [[0, 10], [0, 7, 10], [0, 3, 10, 13], [0, 10, 11]], s: b => b >= 110 ? [8] : [4, 12], h: 16, roll: true, swing: 0.5 },
  boombap: { k: [[0, 7, 10], [0, 10], [0, 6, 9], [0, 7, 9, 14]], s: () => [4, 12], h: 8, swing: 0.58 },
  westcoast: { k: [[0, 3, 8, 10], [0, 8, 11], [0, 3, 10]], s: () => [4, 12], h: 8, swing: 0.54, open: true },
  drill: { k: [[0, 11], [0, 6, 11], [0, 3, 11, 14]], s: b => b >= 110 ? [8, 13] : [4, 12], h: 'drill', swing: 0.5 },
  lofi: { k: [[0, 9], [0, 7, 10], [0, 10]], s: () => [4, 12], h: 8, swing: 0.62, soft: true },
};
const PROG = { minor: [[[0, 'm'], [8, 'M'], [10, 'M'], [7, 'm']], [[0, 'm'], [8, 'M'], [3, 'M'], [10, 'M']], [[0, 'm'], [5, 'm'], [8, 'M'], [7, 'm']]], major: [[[0, 'M'], [7, 'M'], [9, 'm'], [5, 'M']], [[0, 'M'], [5, 'M'], [9, 'm'], [7, 'M']]] };
function sections(bars) {
  if (bars <= 4) return Array(bars).fill('main');
  if (bars <= 8) return [...Array(2).fill('intro'), ...Array(bars - 2).fill('main')];
  return Array.from({ length: bars }, (_, b) => b < 4 ? 'intro' : b < 12 ? 'main' : b < 14 ? 'break' : 'full');
}
const ROLE_ON = {
  drums: s => s === 'main' || s === 'full', kick: s => s === 'main' || s === 'full', bass: s => s === 'main' || s === 'full',
  snare: s => s === 'main' || s === 'full', hats: (s, b, bars) => s === 'main' || s === 'full' || (s === 'intro' && bars >= 16 && b >= 2),
  melody: () => true, melody2: s => s === 'main' || s === 'full', vocal: s => s === 'main' || s === 'break' || s === 'full', fx: () => true,
};
function addInto(out, src, at, gain, maxLen, fadeLen) {
  const n = Math.min(src[0].length, maxLen == null ? Infinity : maxLen, out[0].length - at); if (n <= 0 || at < 0) return;
  const f = Math.min(fadeLen || 0, n);
  for (let c = 0; c < out.length; c++) { const s = src[c] || src[0], d = out[c]; for (let i = 0; i < n; i++) { const g = i >= n - f ? (n - i) / f : 1; d[at + i] += s[i] * gain * g; } }
}
function tile(out, loop, loopBars, barLen, onBar) {
  const bars = Math.round(out[0].length / barLen), f = Math.round(0.003 * SR);
  for (let b = 0; b < bars; b++) {
    if (!onBar(b)) continue; const lb = b % loopBars, src = loop.map(ch => ch.subarray(lb * barLen, (lb + 1) * barLen));
    const prevOn = b > 0 && onBar(b - 1), nextOn = b + 1 < bars && onBar(b + 1);
    for (let c = 0; c < out.length; c++) { const s = src[c] || src[0], d = out[c], at = b * barLen; for (let i = 0; i < s.length && at + i < d.length; i++) { let g = 1; if (!prevOn && i < f) g = i / f; if (!nextOn && i > s.length - f) g = (s.length - i) / f; d[at + i] += s[i] * g; } }
  }
}
const stereo = chs => chs.length > 1 ? [chs[0], chs[1]] : [chs[0], chs[0]];
const peakOf = chs => { let m = 0; for (const c of chs) for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]); if (a > m) m = a; } return m; };
const normTo = (chs, pk) => { const m = peakOf(chs); if (m > 1e-6) { const g = pk / m; for (const c of chs) for (let i = 0; i < c.length; i++) c[i] *= g; } return chs; };
function foldBpm(src, target) { let b = src; while (b * 1.41 < target) b *= 2; while (b / 1.41 > target) b /= 2; return b; }
function loopBarsOf(rec, srcBpm) { const raw = rec.dur * srcBpm / 240; let k = Math.max(1, Math.round(raw)); if (k > 2) k = [2, 4, 8, 16].reduce((a, b) => Math.abs(b - raw) < Math.abs(a - raw) ? b : a, 4); return Math.min(16, k); }
function guessBpm(rec, target) { let best = null, bd = 1e9; for (const k of [1, 2, 4, 8]) { const b = 240 * k / rec.dur; const d = Math.abs(Math.log2(b / target)); if (b >= 50 && b <= 200 && d < bd) { bd = d; best = b; } } return best || target; }

async function buildBeat(opts, onStep) {
  const rng = mulberry(opts.seed * 7919 + 13), pick = a => a[Math.floor(rng() * a.length)];
  const bpm = opts.bpm, bars = opts.bars, beat = 60 / bpm, barLen = Math.round(4 * beat * SR), N = bars * barLen;
  const tk = D.parseKey(opts.key) || D.parseKey('F#m'); const moods = opts.moods, P = PATS[opts.vibe] || PATS.westcoast;
  const sec = sections(bars), on = role => b => ROLE_ON[role](sec[b], b, bars);
  const pl = pool(), tracks = [], used = [];
  const mk = () => [new Float32Array(N), new Float32Array(N)];
  const step = async t => { onStep && onStep(t); await yieldUI(); };
  const hard = moods.has('Hard'), dark = moods.has('Dark'), emo = moods.has('Emotional'), bouncy = moods.has('Bouncy');
  const swing = bouncy ? Math.max(P.swing, 0.58) : P.swing;
  const prog = tk.mode === 'minor' ? pick(PROG.minor) : pick(PROG.major);
  const stepT = (b, s) => { let t = (b * 16 + s) * beat / 4; if (swing > 0.5 && s % 2 === 1 && P.h === 16) t += (swing - 0.5) * beat / 2; else if (swing > 0.5 && s % 4 === 2) t += (swing - 0.5) * beat; return Math.round(t * SR); };

  // ---- drums: a stretched drum loop, else programmed one-shots
  let kickSteps = null;
  if (pl.drum.length) {
    await step('Slicing your drum loop to ' + bpm + ' BPM…');
    const rec = pickBest(pl.drum, r => { const e = eff(r), sb = e.bpm ? foldBpm(e.bpm, bpm) : guessBpm(r, bpm); return -Math.abs(Math.log2(sb / bpm)) * 4; }, rng);
    const buf = await getBuf(rec), e = eff(rec), sb = e.bpm ? foldBpm(+e.bpm, bpm) : guessBpm(rec, bpm), lb = loopBarsOf(rec, sb);
    const segLen = Math.min(buf.length, Math.round(lb * 240 / sb * buf.sampleRate)), chs = stereo(chsOf(buf)).map(c => c.subarray(0, segLen));
    const outLen = lb * barLen, ons = (rec.onsets || []).filter(t => t * buf.sampleRate < segLen - 64);
    const st = Math.abs(segLen / buf.sampleRate * SR - outLen) < 32 ? chs.map(c => { const o = new Float32Array(outLen); o.set(c.subarray(0, outLen)); return o; }) : D.sliceStretch(chs, buf.sampleRate, ons, outLen / segLen, outLen);
    const out = mk(); tile(out, st, lb, barLen, on('drums'));
    tracks.push({ name: 'Drum Loop', role: 'drums', chs: normTo(out, 0.85), fader: hard ? 0.78 : 0.74, pan: 0.5, src: `${rec.name} · ${Math.round(sb * 10) / 10}→${bpm} BPM (beat-sliced)`, fx: hard ? { warm: { on: true, drive: 30, mix: 40 } } : null });
    used.push(`Drum loop “${rec.name}” · ${e.bpm ? Math.round(sb * 10) / 10 : '~' + Math.round(sb)} → ${bpm} BPM, beat-sliced`);
  }
  const hatLayer = pl.drum.length && pl.hat.length && (opts.vibe === 'trap' || opts.vibe === 'drill') && rng() < 0.6;
  const needKit = !pl.drum.length || (hard && pl.kick.length) || hatLayer;
  if (needKit && (pl.kick.length || pl.snare.length || pl.clap.length || pl.hat.length)) {
    await step('Programming ' + (VIBES.find(v => v[0] === opts.vibe) || ['', 'your'])[1] + ' drums from your one-shots…');
    kickSteps = [];
    const kOut = mk(), sOut = mk(), hOut = mk();
    const kRec = pl.kick.length ? pick(pl.kick) : null, sRec = (pl.snare.length || pl.clap.length) ? pick([...pl.snare, ...pl.clap]) : null, hRec = (!pl.drum.length || hatLayer) && pl.hat.length ? pick(pl.hat) : null;
    const kB = kRec && (!pl.drum.length || hard) && stereo(chsOf(await getBuf(kRec))), sB = sRec && stereo(chsOf(await getBuf(sRec))), hB = hRec && stereo(chsOf(await getBuf(hRec)));
    let kp = pick(P.k);
    for (let b = 0; b < bars; b++) {
      if (b % 2 === 0) kp = rng() < 0.7 ? kp : pick(P.k);
      const ks = [...kp]; if (hard && !ks.includes(14) && b % 2 === 1) ks.push(14); if (b % 4 === 3 && rng() < 0.5 && !ks.includes(15)) ks.push(15);
      if (kB && on('kick')(b)) ks.forEach(s => { addInto(kOut, kB, stepT(b, s), s === 0 ? 1 : 0.85, Math.round(beat * 2 * SR), 256); kickSteps.push(b * 16 + s); });
      if (sB && on('snare')(b) && !pl.drum.length) P.s(bpm).forEach(s => addInto(sOut, sB, stepT(b, s), s === 13 ? 0.55 : 1, Math.round(beat * 2 * SR), 256));
      if (hB && on('hats')(b)) {
        const hs = P.h === 16 ? [...Array(16).keys()] : P.h === 'drill' ? [0, 3, 6, 8, 10, 12, 14] : [0, 2, 4, 6, 8, 10, 12, 14];
        hs.forEach(s => {
          const roll = P.roll && b % 2 === 1 && s >= 12 && rng() < 0.6; const v = (P.soft ? 0.55 : 0.8) * (s % 4 === 0 ? 1 : s % 2 === 0 ? 0.75 : 0.55);
          if (roll) { const k = rng() < 0.5 ? 2 : 3; for (let j = 0; j < k; j++) addInto(hOut, hB, stepT(b, s) + Math.round(j * beat / 4 / k * SR), v * (0.7 + 0.3 * j / k), Math.round(beat / 4 / k * SR), 64); }
          else addInto(hOut, hB, stepT(b, s), v, Math.round(beat / 2 * SR), 128);
        });
        if (P.open && b % 2 === 1) addInto(hOut, hB, stepT(b, 14), 0.6, Math.round(beat * SR), 256);
      }
    }
    if (kB) { tracks.push({ name: 'Kick', role: 'kick', chs: normTo(kOut, 0.85), fader: 0.74, pan: 0.5, src: kRec.name + ' · programmed' }); used.push(`Kick “${kRec.name}” · ${opts.vibe} pattern${hard ? ' + extra hits (Hard)' : ''}`); }
    if (sB && !pl.drum.length) { tracks.push({ name: pl.clap.includes(sRec) ? 'Clap' : 'Snare', role: 'snare', chs: normTo(sOut, 0.78), fader: 0.72, pan: 0.5, src: sRec.name + ' · programmed' }); used.push(`Snare/clap “${sRec.name}” · ${P.s(bpm).length === 1 ? 'half-time' : 'backbeat'}`); }
    if (hB) { tracks.push({ name: 'Hats', role: 'hats', chs: normTo(hOut, 0.5), fader: 0.66, pan: 0.6, src: hRec.name + ' · programmed' }); used.push(`Hat “${hRec.name}” · ${P.h === 16 ? '16ths' + (P.roll ? ' with rolls' : '') : P.h === 'drill' ? 'drill pattern' : '8ths'}${swing > 0.5 ? ', swing ' + Math.round(swing * 100) + '%' : ''}`); }
    if (!kB) kickSteps = null;
  }

  // ---- melody: stretched + key-matched loop(s), else an arp from tonal one-shots
  let melodyLoop = false;
  const melPick = pl.melody.length ? pickBest(pl.melody, r => { const e = eff(r), k = D.parseKey(e.key), sh = k ? Math.abs(D.keyShift(k.root, k.mode, tk.root, tk.mode)) : 3, sb = e.bpm ? foldBpm(+e.bpm, bpm) : guessBpm(r, bpm); return -sh * 0.3 - Math.abs(Math.log2(sb / bpm)) * 3; }, rng) : null;
  const melodyFrom = async (rec, role, name, fader, pan) => {
    const e = eff(rec), k = D.parseKey(e.key), semis = k ? D.keyShift(k.root, k.mode, tk.root, tk.mode) : 0;
    const buf = await getBuf(rec), sb = e.bpm ? foldBpm(+e.bpm, bpm) : guessBpm(rec, bpm), lb = loopBarsOf(rec, sb);
    const segLen = Math.min(buf.length, Math.round(lb * 240 / sb * buf.sampleRate)), chs = stereo(chsOf(buf)).map(c => c.subarray(0, segLen));
    let src = chs; if (buf.sampleRate !== SR) src = chs.map(c => D.resample(c, buf.sampleRate, SR));
    const outLen = lb * barLen, st = Math.abs(semis) < 0.01 && Math.abs(src[0].length - outLen) < 32 ? src.map(c => { const o = new Float32Array(outLen); o.set(c.subarray(0, outLen)); return o; }) : D.pitchStretch(src, semis, outLen);
    const out = mk(); tile(out, st, lb, barLen, on(role));
    const fx = {}; if (emo) fx.verb = { on: true, mode: 'hall', mix: 26, size: 70, decay: 60 }; else fx.verb = { on: true, mode: 'plate', mix: 12, size: 40, decay: 35 };
    if (dark) fx.eq = { on: true, air: -6, presence: -3, hpf: 40 }; if (emo) fx.delay = { on: true, mix: 12, time: 50, feedback: 30 };
    tracks.push({ name, role, chs: normTo(out, 0.72), fader, pan, src: `${rec.name} · ${k ? pretty(k.key) + (semis ? (semis > 0 ? ' +' : ' ') + semis + ' st → ' : ' = ') + pretty(tk.key) : 'key unknown'} · ${Math.round(sb * 10) / 10}→${bpm} BPM`, fx });
    used.push(`${name} “${rec.name}” · ${k ? (semis ? `pitched ${semis > 0 ? '+' : ''}${semis} semitones to ${pretty(tk.key)}` : `already in ${pretty(tk.key)}`) : 'key unknown (not shifted)'} · ${Math.round(sb * 10) / 10}→${bpm} BPM`);
  };
  if (melPick) {
    await step('Stretching & key-matching your melody…'); await melodyFrom(melPick, 'melody', 'Melody', 0.68, 0.5); melodyLoop = true;
    const rest = pl.melody.filter(r => r !== melPick);
    if (rest.length && bars >= 8 && rng() < 0.85) { await step('Layering a second melodic sample…'); await melodyFrom(pick(rest), 'melody2', 'Melody 2', 0.56, rng() < 0.5 ? 0.36 : 0.64); }
  } else if (pl.note.length) {
    await step('Writing a ' + pretty(tk.key) + ' arp with your note samples…');
    const rec = pick(pl.note), buf = await getBuf(rec), f0 = rec.f0 || 261.6, chs = stereo(chsOf(buf)), out = mk();
    const pat = pick([[0, 1, 2, 3, 2, 1, 0, 2], [0, 2, 1, 3, 0, 2, 1, 2], [0, 1, 2, 1, 3, 2, 1, 0]]), base = 60 + tk.root - (dark ? 12 : 0);
    for (let b = 0; b < bars; b++) { if (!on('melody')(b)) continue; const [deg, q] = prog[b % 4], tones = q === 'm' ? [0, 3, 7, 12] : [0, 4, 7, 12];
      for (let i = 0; i < 8; i++) { const m = base + deg - (deg > 6 ? 12 : 0) + tones[pat[i]], rate = midiHz(m) / f0, at = stepT(b, i * 2); addInto(out, chs.map(c => D.resampleRate(c.subarray(0, Math.min(c.length, Math.round(beat * rate * SR * 1.2))), rate)), at, i === 0 ? 0.9 : 0.7, Math.round(beat / 2 * SR * 1.6), 512); } }
    tracks.push({ name: 'Arp', role: 'melody', chs: normTo(out, 0.7), fader: 0.64, pan: 0.5, src: rec.name + ' · arp in ' + pretty(tk.key), fx: { verb: { on: true, mode: 'plate', mix: emo ? 26 : 14, size: 50, decay: 45 }, delay: { on: true, mix: 12, time: 40, feedback: 28 } } });
    used.push(`Arp from note “${rec.name}” (f0 ${Math.round(f0)} Hz) · ${prog.map(([d, q]) => D.KEYS[(tk.root + d) % 12].replace('#', '♯') + (q === 'm' ? 'm' : '')).join(' – ')}`);
  }

  // ---- 808: pitched from its detected f0, follows the kick (or a vibe pattern)
  if (pl['808'].length) {
    await step('Tuning your 808 to ' + pretty(tk.key) + '…');
    const rec = pick(pl['808']), buf = await getBuf(rec), f0 = rec.f0 || 46.25, chs = stereo(chsOf(buf)), out = mk();
    const degs = melodyLoop ? [0, 0, 0, rng() < 0.5 ? 7 : 0] : prog.map(p => p[0]);
    const hits = kickSteps && kickSteps.length ? kickSteps : (() => { const h = []; for (let b = 0; b < bars; b++) pick(P.k).forEach(s => h.push(b * 16 + s)); return h; })();
    const hs = hits.filter(h => on('bass')(Math.floor(h / 16))).sort((a, b) => a - b);
    hs.forEach((h, i) => {
      const b = Math.floor(h / 16), deg = degs[b % 4], m = 24 + ((tk.root + deg) % 12) + (dark ? 0 : (((tk.root + deg) % 12) < 4 ? 12 : 0)), rate = midiHz(m) / f0;
      const nextAt = i + 1 < hs.length ? stepT(Math.floor(hs[i + 1] / 16), hs[i + 1] % 16) : N, at = stepT(b, h % 16), len = Math.min(nextAt - at, Math.round(beat * 3 * SR));
      if (len > 64) addInto(out, chs.map(c => D.resampleRate(c.subarray(0, Math.min(c.length, Math.round(len * rate) + 64)), rate)), at, 1, len, Math.round(0.012 * SR));
    });
    tracks.push({ name: '808', role: 'bass', chs: normTo(out, 0.85), fader: hard ? 0.74 : 0.7, pan: 0.5, src: rec.name + ' · tuned to ' + pretty(tk.key) });
    used.push(`808 “${rec.name}” · detected ${Math.round(f0 * 10) / 10} Hz, retuned per note to ${pretty(tk.key)}${melodyLoop ? ' (root, follows your melody)' : ' (' + degs.map(d => D.KEYS[(tk.root + d) % 12].replace('#', '♯')).join('–') + ')'}`);
  }

  // ---- vocal chops from onset slices
  if (pl.vocal.length) {
    await step('Chopping your vocal…');
    const rec = pick(pl.vocal), buf = await getBuf(rec), chs = stereo(chsOf(buf)), sr = buf.sampleRate, out = mk();
    const ons = [0, ...(rec.onsets || [])].map(t => Math.round(t * sr)).filter((v, i, a) => i === 0 || v - a[i - 1] > 0.08 * sr);
    const slices = ons.slice(0, 12).map((a, i) => [a, Math.min(i + 1 < ons.length ? ons[i + 1] : chs[0].length, a + Math.round(beat * sr))]).filter(([a, b]) => b - a > 0.06 * sr);
    if (slices.length) {
      const rh = pick([[0, 6, 10], [0, 3, 8, 11], [2, 6, 12]]), chosen = [pick(slices), pick(slices), pick(slices)];
      for (let b = 0; b < bars; b++) { if (!on('vocal')(b) || (sec[b] === 'main' && b % 2 === 0 && bars > 4)) continue;
        rh.forEach((s, i) => { const [a, e] = chosen[i % chosen.length]; let seg = chs.map(c => c.subarray(a, e)); if (sr !== SR) seg = seg.map(c => D.resample(c, sr, SR)); addInto(out, seg, stepT(b, s), 0.9, Math.round(beat * SR), 384); }); }
      tracks.push({ name: 'Vox Chops', role: 'vocal', chs: normTo(out, 0.7), fader: 0.6, pan: 0.5, src: rec.name + ' · chopped', fx: { delay: { on: true, mix: 18, time: 50, feedback: 35 }, verb: { on: true, mode: 'plate', mix: 16, size: 45, decay: 40 } } });
      used.push(`Vocal chops from “${rec.name}” · ${chosen.length} slices`);
    }
  }
  // ---- fx at section changes
  if (pl.fx.length && bars >= 8) {
    const rec = pick(pl.fx), buf = await getBuf(rec), chs = stereo(chsOf(buf)), out = mk(); let seg = chs; if (buf.sampleRate !== SR) seg = chs.map(c => D.resample(c, buf.sampleRate, SR));
    sec.forEach((s, b) => { if (b === 0 || s !== sec[b - 1]) addInto(out, seg, b * barLen, 0.8, 2 * barLen, Math.round(0.2 * SR)); });
    tracks.push({ name: 'FX', role: 'fx', chs: normTo(out, 0.5), fader: 0.6, pan: 0.5, src: rec.name + ' · section hits' });
    used.push(`FX “${rec.name}” · on each section change`);
  }
  if (!tracks.length) throw new Error('No usable sounds — add drum loops, melodies or one-shots');

  // ---- headroom: keep the summed mix (at the fader gains) under 0 dBFS before the Studio's master
  await step('Balancing levels…');
  const fg = v => v <= 0.005 ? 0 : Math.pow(10, ((v - 0.8) * 30) / 20), sum = new Float32Array(N);
  tracks.forEach(t => { const g = fg(t.fader); for (let i = 0; i < N; i++) sum[i] += (t.chs[0][i] + t.chs[1][i]) * 0.5 * g; });
  const pk = peakOf([sum]); if (pk > 0.9) { const g = 0.9 / pk; tracks.forEach(t => t.chs.forEach(c => { for (let i = 0; i < c.length; i++) c[i] *= g; })); }
  return { tracks, used, bpm, key: tk.key, bars, sec, vibe: opts.vibe, seed: opts.seed, moods: [...moods] };
}
// best-scoring sample, but chosen at random among the near-best ones so Regenerate explores the vault
function pickBest(arr, score, rng) { const sc = arr.map(r => [r, score(r)]).sort((a, b) => b[1] - a[1]); const good = sc.filter(x => x[1] >= sc[0][1] - 1.2); return (good[Math.floor((rng ? rng() : 0) * good.length)] || sc[0])[0]; }
function mkAudioBuffer(chs) {
  let b; try { b = new AudioBuffer({ length: chs[0].length, numberOfChannels: 2, sampleRate: SR }); } catch (e) { const c = window.Studio.ctx(); b = c.createBuffer(2, chs[0].length, SR); }
  b.copyToChannel ? (b.copyToChannel(chs[0], 0), b.copyToChannel(chs[1], 1)) : (b.getChannelData(0).set(chs[0]), b.getChannelData(1).set(chs[1])); return b;
}

async function runBuild(kind) {
  if (B.busy) return;
  const ctxP = window.Studio.ensureCtx();            // unlock audio inside the tap (iOS)
  const bi = $('#bbpm'); if (bi) B.bpm = clamp(Math.round(+bi.value || B.bpm), 50, 200);
  if (kind === 'surprise') {
    const p = PROF || {}; B.vibe = VIBES[Math.floor(Math.random() * VIBES.length)][0];
    const lo = p.bpmLo || 75, hi = p.bpmHi || 145; B.bpm = Math.round(lo + Math.random() * Math.max(1, hi - lo));
    if (B.vibe === 'trap' || B.vibe === 'drill') B.bpm = B.bpm < 100 ? B.bpm * 2 > 170 ? 140 : B.bpm * 2 : B.bpm; if (B.vibe === 'lofi' && B.bpm > 100) B.bpm = Math.round(B.bpm / 2) < 60 ? 80 : Math.round(B.bpm / 2);
    B.bpm = clamp(B.bpm, 60, 170);
    const keys = (p.keys && p.keys.length ? p.keys : ['F#m', 'Am', 'Dm', 'Em', 'Cm']); B.key = keys[Math.floor(Math.random() * keys.length)];
    B.moods = new Set(MOODS.filter(() => Math.random() < 0.35)); B.bars = Math.random() < 0.6 ? 8 : 16; B.seed = 1 + Math.floor(Math.random() * 1e6); B.touched = true;
  } else if (kind === 'regen') { B.seed = 1 + Math.floor(Math.random() * 1e6); }
  else { B.seed = B.seed || 1; }
  B.busy = true; B.lastHTML = ''; renderBuilder();
  const out = $('#bout'), t0 = performance.now();
  const stepUI = t => { if (out) out.innerHTML = `<div class="card" style="padding:16px;margin-top:14px"><div class="row" style="justify-content:space-between;margin-bottom:8px"><b class="gt wm" style="font-size:12px">BUILDING FROM YOUR SOUNDS</b><span class="mut" style="font-size:12px">${((performance.now() - t0) / 1000).toFixed(1)}s</span></div><div class="mut" style="font-size:13px">${esc(t)}</div><div class="bprog"><i></i></div></div>`; };
  try {
    await ctxP.catch(() => {});
    const res = await buildBeat({ bpm: B.bpm, key: resolveKey(), bars: B.bars, vibe: B.vibe, moods: B.moods, seed: B.seed }, stepUI);
    res.buffers = res.tracks.map(t => mkAudioBuffer(t.chs)); res.ms = Math.round(performance.now() - t0);
    B.last = res; B.busy = false; B.lastHTML = resultHTML(res); renderBuilder();
    const r = $('#bout .bres'); if (r && r.scrollIntoView) r.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (e) { console.warn('build', e); B.busy = false; renderBuilder(); toast(e.message || 'Build failed'); }
}
function resultHTML(r) {
  const vn = (VIBES.find(v => v[0] === r.vibe) || ['', r.vibe])[1];
  const lane = t => `<div class="arrow"><b style="color:${t.role === 'drums' || t.role === 'kick' ? '#F4C430' : t.role === 'bass' ? '#D4AF37' : '#E8C77A'}">${esc(t.name)}</b><div>${r.sec.map((s, b) => `<i class="${ROLE_ON[t.role](s, b, r.bars) ? 'on' : ''}"></i>`).join('')}</div></div>`;
  return `<div class="card bres"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><div><span class="badge new">Built from your vault</span><div class="wm gt" style="font-size:16px;margin:8px 0 2px">${esc(vn.toUpperCase())} · ${r.bpm} BPM · ${pretty(r.key)}</div><div class="mut" style="font-size:12px">${r.bars} bars · ${r.tracks.length} tracks · ${r.moods.length ? r.moods.join(', ') + ' · ' : ''}built in ${(r.ms / 1000).toFixed(1)}s · seed ${r.seed}</div></div>
   <div class="row"><button class="btn ghost" data-v="bplay">${V.preview && V.preview.id === 'beat' ? '■ Stop' : '▶ Preview'}</button><button class="btn gold" data-v="open">Open in Studio</button></div></div>
   <div class="arrmap"><div class="arrow sec"><b></b><div>${r.sec.map((s, b) => `<span>${b === 0 || s !== r.sec[b - 1] ? s.toUpperCase() : ''}</span>`).join('')}</div></div>${r.tracks.map(lane).join('')}</div>
   <ul class="used">${r.used.map(u => `<li>${esc(u)}</li>`).join('')}</ul></div>`;
}
async function previewBeat() {
  const was = V.preview && V.preview.id === 'beat'; stopPreview();
  if (!was && B.last) {
    const c = await window.Studio.ensureCtx(), fg = v => Math.pow(10, ((v - 0.8) * 30) / 20) * 0.8, t = c.currentTime + 0.05;
    const srcs = B.last.buffers.map((b, i) => { const s = c.createBufferSource(), g = c.createGain(); s.buffer = b; s.loop = true; g.gain.value = fg(B.last.tracks[i].fader); s.connect(g); g.connect(c.destination); s.start(t); return s; });
    V.preview = { id: 'beat', srcs };
  }
  B.lastHTML = B.last ? resultHTML(B.last) : ''; const o = $('#bout'); if (o) o.innerHTML = B.lastHTML;
}
async function openInStudio() {
  if (!B.last) return; stopPreview(); const r = B.last, vn = (VIBES.find(v => v[0] === r.vibe) || ['', r.vibe])[1];
  await window.Studio.loadProject({ name: `MY SOUNDS · ${vn.toUpperCase()} ${r.bpm}`, bpm: r.bpm, key: r.key, loop: true, tracks: r.tracks.map((t, i) => ({ name: t.name, buffer: r.buffers[i], src: t.src, fader: t.fader, pan: t.pan, fx: t.fx || null })) });
  location.hash = '#studio';
}

/* ---------------- events ---------------- */
document.addEventListener('click', async e => {
  if (!V.mounted) return;
  const el = e.target.closest('[data-v]'); if (!el || el.tagName === 'SELECT') return;
  const card = el.closest('.scard'), rec = card && V.list.find(r => r.id === card.dataset.id), v = el.dataset.v;
  switch (v) {
    case 'filter': V.filter = el.dataset.k; $$('#vfilters .chip').forEach(c => c.classList.toggle('on', c === el)); renderGrid(); break;
    case 'play': if (rec) previewSample(rec); break;
    case 'rename': if (rec) { const n = prompt('Name this sound', rec.name); if (n && n.trim()) { rec.name = n.trim().slice(0, 60); await dbPut(rec); renderGrid(); } } break;
    case 'del': if (rec && confirm(`Delete “${rec.name}” from your vault?`)) { if (V.preview && V.preview.id === rec.id) stopPreview(); await dbDel(rec.id); V.list = V.list.filter(r => r !== rec); V.bufs.delete(rec.id); saveProfile(); renderGrid(); toast('Deleted'); } break;
    case 'bpm': if (rec) { const cur = eff(rec).bpm; const n = prompt(`BPM for “${rec.name}” (estimate: ${rec.bpm || 'none'}). Leave blank to use the estimate.`, cur || ''); if (n === null) break; const x = parseFloat(n); rec.user = rec.user || {}; if (!n.trim()) delete rec.user.bpm; else if (x >= 40 && x <= 260) rec.user.bpm = Math.round(x * 10) / 10; else { toast('Enter a BPM between 40 and 260'); break; } await dbPut(rec); saveProfile(); renderGrid(); } break;
    case 'half': case 'dbl': if (rec) { const cur = eff(rec).bpm; if (!cur) break; const x = Math.round((v === 'half' ? cur / 2 : cur * 2) * 10) / 10; if (x < 40 || x > 260) break; rec.user = rec.user || {}; rec.user.bpm = x; await dbPut(rec); saveProfile(); renderGrid(); } break;
    case 'key': if (rec) { const n = prompt(`Key for “${rec.name}” (estimate: ${rec.key ? pretty(rec.key) : 'none'}). e.g. F#m, A, Bbm. Leave blank to use the estimate.`, eff(rec).key || ''); if (n === null) break; rec.user = rec.user || {}; if (!n.trim()) delete rec.user.key; else { const k = D.parseKey(n); if (!k) { toast('Try a key like F#m, A, Bbm'); break; } rec.user.key = k.key; } await dbPut(rec); saveProfile(); renderGrid(); } break;
    case 'bpm-': case 'bpm+': { const i = $('#bbpm'); B.bpm = clamp((+i.value || B.bpm) + (v === 'bpm+' ? 1 : -1), 50, 200); i.value = B.bpm; B.touched = true; break; }
    case 'bars': B.bars = +el.dataset.k; B.touched = true; renderBuilder(); break;
    case 'vibe': B.vibe = el.dataset.k; B.touched = true; renderBuilder(); break;
    case 'mood': { const k = el.dataset.k; B.moods.has(k) ? B.moods.delete(k) : B.moods.add(k); B.touched = true; renderBuilder(); break; }
    case 'build': runBuild('build'); break;
    case 'regen': runBuild('regen'); break;
    case 'surprise': runBuild('surprise'); break;
    case 'bplay': previewBeat(); break;
    case 'open': openInStudio(); break;
  }
});
document.addEventListener('change', async e => {
  if (!V.mounted) return; const t = e.target;
  if (t.id === 'vfile') { const fs = [...t.files]; t.value = ''; addFiles(fs); return; }
  if (t.id === 'bkey') { B.key = t.value; B.touched = true; return; }
  if (t.id === 'bbpm') { B.bpm = clamp(Math.round(+t.value || B.bpm), 50, 200); t.value = B.bpm; B.touched = true; return; }
  if (t.matches('select.stag')) { const card = t.closest('.scard'), rec = card && V.list.find(r => r.id === card.dataset.id); if (!rec) return; const [tag, sub] = t.value.split(':'); rec.user = rec.user || {}; rec.user.tag = tag; rec.user.sub = sub || ''; await dbPut(rec); saveProfile(); renderGrid(); }
});
document.addEventListener('dragover', e => { if (V.mounted !== 'sounds') return; e.preventDefault(); const d = $('#vdrop'); if (d) d.classList.add('over'); });
document.addEventListener('dragleave', e => { const d = $('#vdrop'); if (d && (!e.relatedTarget || !d.contains(e.relatedTarget))) d.classList.remove('over'); });
document.addEventListener('drop', e => { if (V.mounted !== 'sounds') return; e.preventDefault(); const d = $('#vdrop'); if (d) d.classList.remove('over'); const fs = e.dataTransfer && e.dataTransfer.files; if (fs && fs.length) addFiles(fs); });
window.addEventListener('resize', () => { if (V.mounted === 'sounds') drawWaves($('#vgrid')); });

/* ---------------- public API for app.js ---------------- */
window.Vault = {
  soundsHTML, aiMineHTML, aiTabs,
  async mount(which) { V.mounted = which; await load(); if (V.mounted !== which) return; if (which === 'sounds') { const c = $('#styleCard'); if (c) c.outerHTML = styleCard(); renderGrid(); } else renderBuilder(); },
  unmount() { V.mounted = null; stopPreview(); },
  _debug: { V, B, load, addFiles, buildBeat, computeProfile, eff, getBuf, runBuild, openInStudio, profile: () => PROF },
};
})();
