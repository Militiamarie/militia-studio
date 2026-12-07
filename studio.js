/* ============================================================================
   MILITIA STUDIO — Phase 2 real DAW engine (Web Audio, client-side only).
   Transport + metronome + loop, multitrack import/record, real mixer
   (Gain/StereoPanner/Analyser), per-track VoxBox inserts and the Smart Master
   chain — both reused from melitia-master (see mm-engine.js) — and offline
   WAV export. Gold on black UI.
   ============================================================================ */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const AC = window.AudioContext || window.webkitAudioContext;
const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const COLORS = ['#F4C430', '#D4AF37', '#E8C77A', '#FFE9A8', '#BF953F', '#F7D774', '#C9A646', '#FFF1B8'];
const SR_DEFAULT = 44100;
const toast = t => { const e = $('#toast'); if (!e) return; e.textContent = t; e.classList.add('on'); clearTimeout(e._t); e._t = setTimeout(() => e.classList.remove('on'), 2600); };
const ICO = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
  rec: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6"/></svg>',
  back: '<svg viewBox="0 0 24 24" style="stroke:#F4C430;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round"><path d="M15 5l-7 7 7 7"/></svg>',
  crown: '<svg viewBox="0 0 24 24"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  dl: '<svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M4 19h16"/></svg>',
  save: '<svg viewBox="0 0 24 24"><path d="M7 18a5 5 0 0 1-.6-9.96A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9"/><path d="M12 12v8M9 15l3-3 3 3"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 6h6l2 2h10v11H3z"/></svg>',
  post: '<svg viewBox="0 0 24 24"><path d="M4 12v7h16v-7M12 3v13M7 8l5-5 5 5"/></svg>',
};

/* ---------------- project state ---------------- */
let uid = 1;
const newFx = () => { const v = JSON.parse(JSON.stringify(VOX_DEFAULT)); v.on = true; return v; };
const mkTrack = (name, color, over = {}) => Object.assign({ id: uid++, name, color, buffer: null, offset: 0, fader: 0.74, pan: 0.5, mute: false, solo: false, arm: false, fx: newFx(), fxPreset: 'Off', peaks: null, src: '' }, over);
const P = { name: 'GRAND RONDE GOLD', bpm: 92, key: 'F♯m', tracks: [], master: 0.66, click: false, loop: false, demo: false, gen: 0 };
function emptyProject(name) {
  P.name = name; P.tracks = [mkTrack('Drums', COLORS[0]), mkTrack('Bass', COLORS[1]), mkTrack('Melody', COLORS[2]), mkTrack('Vocals', COLORS[3])];
}
emptyProject('GRAND RONDE GOLD');

/* ---------------- engine ---------------- */
const E = { ctx: null, worklets: false, recWorklet: false, segs: [], pos: 0, playing: false, mode: 'mix', mastered: null, masterRes: null, masterSrcName: 'Full mix', clickNext: 0, raf: 0, timer: 0, rec: null, stream: null, mounted: false };
const spb = () => 60 / P.bpm, barSec = () => 4 * spb();
const anySolo = () => P.tracks.some(t => t.solo);
const clipLen = t => Math.max(0.02, t.buffer.duration - (t.trimS || 0) - (t.trimE || 0));   // Phase 4: clips can be trimmed
const projEnd = () => Math.max(0, ...P.tracks.filter(t => t.buffer).map(t => t.offset + clipLen(t)));
const viewLen = () => { const b = barSec(); return Math.max(8 * b, Math.ceil(projEnd() / b - 1e-6) * b); };
const loopRange = () => { const b = barSec(); return [0, Math.max(b, Math.ceil((projEnd() || 8 * b) / b - 1e-6) * b)]; };

async function ensureCtx() {
  if (!E.ctx) {
    try { E.ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { E.ctx = new AC(); }
    const c = E.ctx;
    try { c.resume(); } catch (e) {}   // resume synchronously inside the user gesture (iOS)
    // unlock iOS: play one silent buffer inside the gesture
    try { const b = c.createBuffer(1, 1, 22050), s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0); } catch (e) {}
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
    const m = E.m = {};
    m.in = c.createGain();
    m.fader = c.createGain(); m.fader.gain.value = faderGain(P.master);
    m.post = c.createGain();                 // mastered (B) playback joins here
    m.out = c.createGain();
    m.split = c.createChannelSplitter(2); m.anL = c.createAnalyser(); m.anR = c.createAnalyser();
    m.anIn = c.createAnalyser();
    [m.anL, m.anR, m.anIn].forEach(a => { a.fftSize = 1024; });
    m.in.connect(m.anIn); m.in.connect(m.fader); m.fader.connect(m.post); m.post.connect(m.out); m.out.connect(c.destination);
    m.out.connect(m.split); m.split.connect(m.anL, 0); m.split.connect(m.anR, 1);
    m.click = c.createGain(); m.click.gain.value = 0.5; m.click.connect(c.destination);
    P.tracks.forEach(buildTrackNodes);
    E.worklets = await mmLoadWorklets(c).catch(() => false);
    if (E.worklets) try {
      const src = "const MMS=(" + MM_STUDIO_SOURCE.toString() + ")();\nconst MMV=(" + MM_VOX_SOURCE.toString() + ")(MMS);\n" +
        "class MSVox extends AudioWorkletProcessor{constructor(o){super();this.d=new MMV.VoxDSP(sampleRate,(o.processorOptions||{}).v||{});this.alive=true;this.port.onmessage=e=>{const m=e.data||{};if(m.kill)this.alive=false;else if(m.v)this.d=new MMV.VoxDSP(sampleRate,m.v)}}" +
        "process(i,o){if(!this.alive)return false;const a=i[0],b=o[0],n=b[0].length;if(!a||!a.length){for(const c of b)c.fill(0);return true}this.d.process([a[0],a[1]||a[0]],[b[0],b[1]||new Float32Array(n)],n,0);return true}}registerProcessor('ms-vox',MSVox);";
      const url = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
      await c.audioWorklet.addModule(url); URL.revokeObjectURL(url); E.msVox = true;
    } catch (e) { E.msVox = false; }
    if (E.worklets) { P.tracks.forEach(rebuildFx); }
    try {
      if (c.audioWorklet) {
        const src = "class MSRec extends AudioWorkletProcessor{constructor(){super();this.b=[];this.n=0;this.t=0}process(i,o){const c=i[0];if(c&&c[0]){if(!this.n)this.t=currentTime;this.b.push(c[0].slice(0));this.n+=c[0].length;if(this.n>=4096){const d=new Float32Array(this.n);let p=0;for(const x of this.b){d.set(x,p);p+=x.length}this.port.postMessage({t:this.t,d},[d.buffer]);this.b=[];this.n=0}}if(o[0]&&o[0][0])o[0][0].fill(0);return true}}registerProcessor('ms-rec',MSRec);";
        const url = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
        await c.audioWorklet.addModule(url); URL.revokeObjectURL(url); E.recWorklet = true;
      }
    } catch (e) { E.recWorklet = false; }
  }
  if (E.ctx.state !== 'running') { try { await E.ctx.resume(); } catch (e) {} }
  updateEngineBanner();
  return E.ctx;
}
const faderGain = v => v <= 0.005 ? 0 : Math.pow(10, ((v - 0.8) * 30) / 20);
const faderDb = v => { if (v <= 0.005) return '-∞'; const d = (v - 0.8) * 30; return Math.abs(d) < 0.05 ? '0.0' : (d > 0 ? '+' : '') + d.toFixed(1); };

function buildTrackNodes(t) {
  const c = E.ctx; if (!c) return;
  const n = t.n = {};
  n.in = c.createGain(); n.chainOut = c.createGain();
  n.pan = c.createStereoPanner ? c.createStereoPanner() : null;
  n.gain = c.createGain(); n.mute = c.createGain(); n.an = c.createAnalyser(); n.an.fftSize = 1024;
  n.chainOut.connect(n.pan || n.gain); if (n.pan) n.pan.connect(n.gain);
  n.gain.connect(n.mute); n.mute.connect(n.an); n.mute.connect(E.m.in);
  applyMix(t, true); rebuildFx(t);
}
function applyMix(t, now) {
  if (!t.n) return; const c = E.ctx, T = now ? 0 : 0.015;
  const g = faderGain(t.fader), m = (t.mute || (anySolo() && !t.solo)) ? 0 : 1;
  if (T) { t.n.gain.gain.setTargetAtTime(g, c.currentTime, T); t.n.mute.gain.setTargetAtTime(m, c.currentTime, T); if (t.n.pan) t.n.pan.pan.setTargetAtTime(t.pan * 2 - 1, c.currentTime, T); }
  else { t.n.gain.gain.value = g; t.n.mute.gain.value = m; if (t.n.pan) t.n.pan.pan.value = t.pan * 2 - 1; }
}
const applyAllMix = () => P.tracks.forEach(t => applyMix(t));
const fxDsp = v => v.on && voxDspActive(v), fxNative = v => v.on && voxFxActive(v);
const nativeOnly = v => { const c = JSON.parse(JSON.stringify(v)); ['eq', 'dess', 'comp', 'gate', 'proq', 'proc', 'cla', 'ssl', 'api'].forEach(k => { if (c[k]) c[k].on = false; }); return c; };
// Records every node a builder creates so a rebuilt chain (incl. feedback loops) can be fully torn down.
function recordingCtx(ctx, list) {
  return new Proxy(ctx, { get(t, k) { const v = t[k]; if (typeof v === 'function') return (...a) => { const r = v.apply(t, a); if (r instanceof AudioNode) list.push(r); return r; }; return v; } });
}
function makeVoxNode(c, v) {
  if (E.msVox) { const n = new AudioWorkletNode(c, 'ms-vox', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers', processorOptions: { v } }); n._ms = true; return n; }
  return mmMakeVoxNode(c, false, v, null);
}
function killNode(x) {
  try { x.disconnect(); } catch (e) {}
  if (x._ms) try { x.port.postMessage({ kill: true }); } catch (e) {}
  if (x.onaudioprocess) x.onaudioprocess = null;
  if (typeof OscillatorNode !== 'undefined' && x instanceof OscillatorNode) try { x.stop(); } catch (e) {}
  if (typeof AudioBufferSourceNode !== 'undefined' && x instanceof AudioBufferSourceNode) try { x.stop(); } catch (e) {}
}
function rebuildFx(t) {
  if (!t.n) return; const c = E.ctx, n = t.n;
  try { n.in.disconnect(); } catch (e) {}
  if (n.vox) try { n.vox.disconnect(); } catch (e) {}
  (n.chain || []).forEach(killNode); n.chain = [];
  let node = n.in;
  try {
    if (fxDsp(t.fx)) {
      const v = JSON.parse(JSON.stringify(t.fx));
      if (n.vox && n.vox._ms) n.vox.port.postMessage({ v }); else { if (n.vox) killNode(n.vox); n.vox = makeVoxNode(c, v); }
      node.connect(n.vox); node = n.vox;
    } else if (n.vox) { killNode(n.vox); n.vox = null; }
    if (fxNative(t.fx)) { const list = []; node = buildVoxGraph(recordingCtx(c, list), node, nativeOnly(t.fx), null, false); n.chain = list; }
  } catch (e) { console.warn('FX build failed', e); try { n.in.disconnect(); } catch (x) {} node = n.in; }
  node.connect(n.chainOut);
}
const fxTimers = new Map();
const rebuildSoon = t => { clearTimeout(fxTimers.get(t.id)); fxTimers.set(t.id, setTimeout(() => rebuildFx(t), 90)); };

/* ---------------- transport ---------------- */
function position() {
  if (!E.playing || !E.ctx) return E.pos;
  const now = E.ctx.currentTime; let s = E.segs[0];
  for (const g of E.segs) if (g.startCtx <= now) s = g;
  return clamp(s.startPos + (now - s.startCtx), s.startPos, s.endPos);
}
function startSegment(pos, when) {
  const c = E.ctx, srcs = [];
  const end = P.loop ? loopRange()[1] : Math.max(projEnd(), pos);
  if (E.mode === 'master' && E.mastered) {
    const b = E.mastered;
    if (pos < b.duration) { const s = c.createBufferSource(); s.buffer = b; s.connect(E.m.post); s.start(when, pos); srcs.push(s); }
  } else {
    P.tracks.forEach(t => {
      if (!t.buffer || !t.n) return; const len = clipLen(t), ts = t.trimS || 0, a = t.offset, b = t.offset + len;
      if (b <= pos || a >= end) return;
      const s = c.createBufferSource(); s.buffer = t.buffer; s.connect(t.n.in);
      if (pos >= a) s.start(when, ts + (pos - a), b - pos); else s.start(when + (a - pos), ts, len);
      srcs.push(s);
    });
  }
  const segEnd = P.loop ? end : Math.max(end, E.mode === 'master' && E.mastered ? E.mastered.duration : end);
  if (P.loop) srcs.forEach(s => { try { s.stop(when + (segEnd - pos)); } catch (e) {} });
  const seg = { startCtx: when, startPos: pos, endPos: segEnd, srcs, next: false };
  E.segs.push(seg); if (E.segs.length > 3) E.segs.shift();
  return seg;
}
async function play() {
  const c = await ensureCtx(); if (E.playing) return;
  if (!P.tracks.some(t => t.buffer) && !(E.mode === 'master' && E.mastered) && !E.rec) { toast('Import or record audio first ✦'); return; }
  let pos = E.pos; const [ls, le] = loopRange();
  if (P.loop && (pos >= le || pos < ls)) pos = ls;
  if (!P.loop && pos >= Math.max(projEnd(), E.mode === 'master' && E.mastered ? E.mastered.duration : 0) - 0.01 && !E.rec) pos = 0;
  E.segs = []; E.playing = true; E.pos = pos;
  const when = c.currentTime + 0.06; startSegment(pos, when);
  E.clickFrom = when;
  E.timer = setInterval(schedule, 25); schedule();
  syncTransportUI();
}
function stopSources() { E.segs.forEach(g => g.srcs.forEach(s => { try { s.stop(); } catch (e) {} try { s.disconnect(); } catch (e) {} })); E.segs = []; }
function pause() { if (!E.playing) return; E.pos = position(); E.playing = false; clearInterval(E.timer); stopSources(); if (E.rec) stopRecording(); syncTransportUI(); }
function stop() { const was = E.playing; pause(); if (!was || E.pos === 0) E.pos = 0; else E.pos = 0; syncTransportUI(); drawPlayhead(); }
function seek(p) { const was = E.playing; if (was) { E.playing = false; clearInterval(E.timer); stopSources(); } E.pos = clamp(p, 0, viewLen()); if (was && !E.rec) play(); drawPlayhead(); }
function schedule() {
  if (!E.playing) return; const c = E.ctx, now = c.currentTime, last = E.segs[E.segs.length - 1];
  if (P.loop && !last.next && now >= last.startCtx + (last.endPos - last.startPos) - 0.2) {
    last.next = true; const [ls] = loopRange(); startSegment(ls, last.startCtx + (last.endPos - last.startPos));
  }
  if (!P.loop && !E.rec && position() >= last.endPos - 0.001 && now > last.startCtx + (last.endPos - last.startPos) + 0.05) { E.playing = false; clearInterval(E.timer); stopSources(); E.pos = 0; syncTransportUI(); drawPlayhead(); return; }
  if (P.click) scheduleClicks(now, now + 0.15);
}
function scheduleClicks(w0, w1) {
  const c = E.ctx, b = spb();
  E.segs.forEach(g => {
    const segDur = g.endPos - g.startPos;
    const a = Math.max(w0, g.startCtx, E.clickFrom || 0), z = Math.min(w1, g.startCtx + segDur);
    if (z <= a) return;
    const p0 = g.startPos + (a - g.startCtx), p1 = g.startPos + (z - g.startCtx);
    for (let k = Math.ceil(p0 / b - 1e-9); k * b < p1; k++) {
      const t = g.startCtx + (k * b - g.startPos); if (t <= (E.lastClick || 0) + 1e-3) continue; E.lastClick = t;
      const o = c.createOscillator(), env = c.createGain(); o.frequency.value = k % 4 === 0 ? 1760 : 1175;
      env.gain.setValueAtTime(0.0001, t); env.gain.exponentialRampToValueAtTime(k % 4 === 0 ? 0.9 : 0.5, t + 0.002); env.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(env); env.connect(E.m.click); o.start(t); o.stop(t + 0.06);
    }
  });
}

/* ---------------- recording ---------------- */
async function startRecording() {
  if (!window.isSecureContext) { banner('Mic recording needs HTTPS — open the live https:// app.', true); return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { banner('This browser can’t record from the mic.', true); return; }
  let t = P.tracks.find(x => x.arm);
  if (!t) { t = P.tracks.find(x => /vocal/i.test(x.name) && !x.buffer) || P.tracks.find(x => !x.buffer) || P.tracks[P.tracks.length - 1]; t.arm = true; }
  const gum = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const c = await ensureCtx();
  banner('🎙️ Tap “Allow” so Militia Studio can use your mic…');
  try { E.stream = await gum; } catch (e) {
    banner(e && e.name === 'NotAllowedError' ? 'Mic access was blocked. On iPad: Settings › Safari › Microphone › Allow, then reload.' : 'Couldn’t open the mic: ' + (e.message || e.name), true);
    syncTransportUI(); return;
  }
  try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch (e) {}
  if (c.state !== 'running') await c.resume();
  banner('');
  const srcN = c.createMediaStreamSource(E.stream), sink = c.createGain(); sink.gain.value = 0; sink.connect(c.destination);
  const R = E.rec = { track: t, chunks: [], startPos: E.playing ? position() : E.pos, t0: 0, srcN, sink, node: null };
  const lat = (c.baseLatency || 0) + (c.outputLatency || 0);
  R.trim = Math.round(lat * c.sampleRate);
  const onChunk = (t0, d) => { if (!R.t0Set) { R.t0Set = true; R.first = t0; } R.chunks.push({ t: t0, d }); };
  if (E.recWorklet) { R.node = new AudioWorkletNode(c, 'ms-rec', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] }); R.node.port.onmessage = e => onChunk(e.data.t, e.data.d); }
  else { R.node = c.createScriptProcessor(4096, 1, 1); R.node.onaudioprocess = e => onChunk(e.playbackTime, new Float32Array(e.inputBuffer.getChannelData(0))); }
  srcN.connect(R.node); R.node.connect(sink);
  if (!E.playing) { E.pos = R.startPos; await play(); }
  R.ctxStart = E.segs.length ? E.segs[E.segs.length - 1].startCtx : c.currentTime;
  R.startPos = E.segs.length ? E.segs[E.segs.length - 1].startPos : R.startPos;
  syncTransportUI(); toast('● Recording into ' + t.name);
}
function stopRecording() {
  const R = E.rec; if (!R) return; E.rec = null;
  try { R.srcN.disconnect(); R.node.disconnect(); R.sink.disconnect(); } catch (e) {}
  if (E.stream) { E.stream.getTracks().forEach(x => x.stop()); E.stream = null; }
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
  const c = E.ctx, sr = c.sampleRate;
  // keep samples captured from the moment playback started; compensate round-trip latency
  let total = 0; R.chunks.forEach(k => total += k.d.length);
  if (!total) { toast('Nothing was recorded'); syncTransportUI(); return; }
  const all = new Float32Array(total); let p = 0; R.chunks.forEach(k => { all.set(k.d, p); p += k.d.length; });
  const firstT = R.chunks[0].t; let skip = Math.round((R.ctxStart - firstT) * sr) + (R.trim || 0);
  let offset = R.startPos; if (skip < 0) { offset += -skip / sr; skip = 0; }
  const data = all.subarray(Math.min(skip, all.length - 1));
  if (data.length < sr * 0.1) { toast('Recording too short'); syncTransportUI(); return; }
  const buf = c.createBuffer(1, data.length, sr); buf.copyToChannel ? buf.copyToChannel(data, 0) : buf.getChannelData(0).set(data);
  setTrackAudio(R.track, buf, offset, 'Recorded take');
  R.track.arm = false; toast('Saved take on ' + R.track.name + ' ✦'); render(); 
}

/* ---------------- import ---------------- */
async function decodeFile(file) {
  const ab = await file.arrayBuffer();
  const c = E.ctx || new OAC(2, 1, SR_DEFAULT);
  return await new Promise((res, rej) => { const p = c.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej); });
}
async function importInto(t, file) {
  if (!file) return;
  try {
    banner('Loading “' + file.name + '”…');
    const buf = await decodeFile(file);
    setTrackAudio(t, buf, t.buffer ? t.offset : 0, file.name);
    banner(''); toast('Imported into ' + t.name + ' ✦'); render();
  } catch (e) { banner('Couldn’t read that file (' + (e && e.message || 'unsupported format') + '). Try WAV, MP3 or M4A.', true); }
}
function pickFile(t) {
  const i = document.createElement('input'); i.type = 'file'; i.accept = 'audio/*,.wav,.mp3,.m4a,.aac,.aif,.aiff,.flac,.ogg,.caf,.webm';
  i.style.display = 'none'; document.body.appendChild(i);
  i.onchange = () => { const f = i.files && i.files[0]; i.remove(); ensureCtx().then(() => importInto(t, f)); };
  i.click();
}
function setTrackAudio(t, buf, offset, src) { t.trimS = 0; t.trimE = 0; t.audioKey = null; t.buffer = buf; t.offset = Math.max(0, offset || 0); t.peaks = computePeaks(buf); t.src = src || ''; E.mastered = null; E.masterRes = null; if (E.mode === 'master') E.mode = 'mix'; }
function computePeaks(buf, cols = 2000) {
  const n = buf.length, ch = [], out = new Float32Array(cols);
  for (let c = 0; c < buf.numberOfChannels; c++) ch.push(buf.getChannelData(c));
  const step = n / cols;
  for (let i = 0; i < cols; i++) { let m = 0; const a = Math.floor(i * step), b = Math.min(n, Math.floor((i + 1) * step)); for (const d of ch) for (let j = a; j < b; j += 2) { const v = Math.abs(d[j]); if (v > m) m = v; } out[i] = m; }
  let mx = 0; for (const v of out) if (v > mx) mx = v; if (mx > 0) for (let i = 0; i < cols; i++) out[i] /= mx;
  return out;
}

/* ---------------- demo beat (synthesised, original) ---------------- */
async function buildDemo() {
  const gen = P.gen;                          // a project loaded meanwhile (e.g. from the beat builder) wins
  const sr = SR_DEFAULT, bpm = 92, b = 60 / bpm, bars = 8, len = Math.floor(bars * 4 * b * sr);
  const noise = (c, dur) => { const n = c.createBuffer(1, Math.ceil(dur * sr), sr), d = n.getChannelData(0); let x = 12345; for (let i = 0; i < d.length; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; d[i] = x / 0x3fffffff - 1; } return n; };
  const norm = (buf, pk) => { let m = 0; for (let c = 0; c < buf.numberOfChannels; c++) for (const v of buf.getChannelData(c)) m = Math.max(m, Math.abs(v)); if (m) for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= pk / m; } return buf; };
  const drums = async () => {
    const c = new OAC(2, len, sr), nb = noise(c, 0.3), out = c.createGain(); out.connect(c.destination);
    for (let bar = 0; bar < bars; bar++) for (let s = 0; s < 16; s++) {
      const t = (bar * 16 + s) * b / 4 + 0.01;
      if ([0, 7, 10].includes(s) || (bar % 2 && s === 14)) { const o = c.createOscillator(), g = c.createGain(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.14); g.gain.setValueAtTime(1, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.45); o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.5); }
      if (s === 4 || s === 12) { const n = c.createBufferSource(); n.buffer = nb; const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1900; f.Q.value = 0.7; const g = c.createGain(); g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2); n.connect(f); f.connect(g); g.connect(out); n.start(t); const o = c.createOscillator(), og = c.createGain(); o.frequency.value = 190; og.gain.setValueAtTime(0.5, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.09); o.connect(og); og.connect(out); o.start(t); o.stop(t + 0.1); }
      if (s % 2 === 0 || (bar % 4 === 3 && s > 11)) { const n = c.createBufferSource(); n.buffer = nb; const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7500; const g = c.createGain(), p = c.createStereoPanner(); p.pan.value = 0.25; g.gain.setValueAtTime(s % 4 === 2 ? 0.32 : 0.2, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05); n.connect(f); f.connect(g); g.connect(p); p.connect(out); n.start(t); n.stop(t + 0.06); }
    }
    return norm(await c.startRendering(), 0.8);
  };
  const ROOTS = [46.25, 36.71, 55.0, 41.2]; // F#1 D1 A1 E1
  const CH = [[369.99, 440, 554.37], [293.66, 369.99, 440], [440, 554.37, 659.25], [329.63, 415.3, 493.88]];
  const bass = async () => {
    const c = new OAC(2, len, sr), ws = c.createWaveShaper(), cv = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; cv[i] = Math.tanh(2.2 * x); } ws.curve = cv;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; ws.connect(lp); lp.connect(c.destination);
    for (let bar = 0; bar < bars; bar++) { const f = ROOTS[bar % 4]; [[0, 1.4, 1], [2.5, 0.9, 1], [3.5, 0.45, 2]].forEach(([beat, d, mul]) => { const t = (bar * 4 + beat) * b + 0.01, o = c.createOscillator(), g = c.createGain(); o.frequency.setValueAtTime(f * mul * 1.5, t); o.frequency.exponentialRampToValueAtTime(f * mul, t + 0.06); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.8, t + 0.01); g.gain.setTargetAtTime(0.0001, t + d * 0.7, d * 0.25); o.connect(g); g.connect(ws); o.start(t); o.stop(t + d + 0.4); }); }
    return norm(await c.startRendering(), 0.75);
  };
  const melody = async () => {
    const c = new OAC(2, len, sr), lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600; lp.Q.value = 2;
    const d = c.createDelay(1), fb = c.createGain(), wet = c.createGain(); d.delayTime.value = b * 0.75; fb.gain.value = 0.32; wet.gain.value = 0.3;
    lp.connect(c.destination); lp.connect(d); d.connect(fb); fb.connect(d); d.connect(wet); wet.connect(c.destination);
    const pat = [0, 1, 2, 1, 0, 2, 1, 2];
    for (let bar = 0; bar < bars; bar++) for (let s = 0; s < 8; s++) {
      const t = (bar * 4 + s / 2) * b + 0.01, f = CH[bar % 4][pat[s]] * (s === 7 && bar % 2 ? 2 : 1);
      [['triangle', 1, -0.3], ['sawtooth', 1.003, 0.3]].forEach(([type, det, pan]) => { const o = c.createOscillator(), g = c.createGain(), p = c.createStereoPanner(); o.type = type; o.frequency.value = f * det; p.pan.value = pan; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(type === 'triangle' ? 0.5 : 0.12, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42); o.connect(g); g.connect(p); p.connect(lp); o.start(t); o.stop(t + 0.45); });
    }
    return norm(await c.startRendering(), 0.7);
  };
  const [D, B, M] = await Promise.all([drums(), bass(), melody()]);
  if (P.gen !== gen || P.demo) return;
  const T = P.tracks;
  setTrackAudio(T[0], D, 0, 'Demo · drums (synth)'); setTrackAudio(T[1], B, 0, 'Demo · 808 (synth)'); setTrackAudio(T[2], M, 0, 'Demo · keys (synth)');
  T[0].fader = 0.72; T[1].fader = 0.7; T[2].fader = 0.64; T[2].pan = 0.58;
  T[2].fx.verb = Object.assign(T[2].fx.verb, { on: true, mode: 'plate', mix: 16, size: 40, decay: 35 });
  P.demo = true;
}

/* ---------------- offline mix render + export ---------------- */
async function renderMix(onlyTrack) {
  const sr = (E.ctx && E.ctx.sampleRate) || SR_DEFAULT;
  const tracks = P.tracks.filter(t => t.buffer && (onlyTrack ? t === onlyTrack : !(t.mute || (anySolo() && !t.solo))));
  if (!tracks.length) throw new Error('No audible audio to render');
  let tail = 0.4; tracks.forEach(t => { if (fxNative(t.fx)) tail = Math.max(tail, voxTailSeconds(t.fx)); });
  const end = Math.max(...tracks.map(t => t.offset + clipLen(t)));
  const len = Math.ceil((end + Math.min(tail, 8)) * sr);
  const off = new OAC(2, len, sr), mg = off.createGain(); mg.gain.value = onlyTrack ? 1 : faderGain(P.master); mg.connect(off.destination);
  for (const t of tracks) {
    let buf = t.buffer;
    if (fxDsp(t.fx)) { const st = buf.numberOfChannels > 1 ? buf : monoToStereo(buf); buf = (await renderVoxDsp(st, t.fx)).buffer; }
    const s = off.createBufferSource(); s.buffer = buf; let node = s;
    if (fxNative(t.fx)) node = buildVoxGraph(off, node, nativeOnly(t.fx), null, false);
    const g = off.createGain(); g.gain.value = onlyTrack ? 1 : faderGain(t.fader);
    if (off.createStereoPanner) { const p = off.createStereoPanner(); p.pan.value = t.pan * 2 - 1; node.connect(p); p.connect(g); } else node.connect(g);
    g.connect(mg); s.start(t.offset, t.trimS || 0, clipLen(t) + (buf !== t.buffer ? Math.min(tail, 6) : 0));
  }
  return await off.startRendering();
}
function monoToStereo(b) { const o = new AudioBuffer({ length: b.length, numberOfChannels: 2, sampleRate: b.sampleRate }); o.getChannelData(0).set(b.getChannelData(0)); o.getChannelData(1).set(b.getChannelData(0)); return o; }
function download(blob, name) {
  const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const fileBase = () => P.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'militia-studio';
async function exportMix() {
  try {
    banner('Rendering your mix offline…');
    await new Promise(r => setTimeout(r, 30));
    const buf = await renderMix(); const blob = bufferToWavBlob(buf);
    E.lastExport = { bytes: blob.size, seconds: buf.duration };
    download(blob, fileBase() + '-mix.wav'); banner(''); toast('Mix exported · ' + buf.duration.toFixed(1) + ' s WAV ✦');
  } catch (e) { banner('Export failed: ' + e.message, true); }
}

/* ---------------- Phase 4: clip move + trim (pointer drag, snaps to 1/16 notes; hold Shift for free) ---------------- */
function bindClips(root) {
  $$('.clip.real', root).forEach(el => {
    const lane = el.closest('.lane'), t = lane && trackById(lane.dataset.lane); if (!t) return;
    el.addEventListener('pointerdown', e => {
      if (e.button > 0 || !t.buffer) return; e.preventDefault(); e.stopPropagation();
      const mode = (e.target.dataset && e.target.dataset.trim) || 'move', lt = el.parentElement, W = lt.getBoundingClientRect().width, L = viewLen(), x0 = e.clientX;
      const o0 = t.offset, s0 = t.trimS || 0, e0 = t.trimE || 0, d = t.buffer.duration, grid = spb() / 4; let moved = false;
      try { el.setPointerCapture(e.pointerId); } catch (x) {} el.classList.add('drag');
      const mv = ev => {
        const dt = (ev.clientX - x0) / W * L; if (Math.abs(ev.clientX - x0) > 3) moved = true; if (!moved) return;
        const snap = v => ev.shiftKey ? v : Math.round(v / grid) * grid;
        if (mode === 'move') t.offset = Math.max(0, snap(o0 + dt));
        else if (mode === 'l') { let off = snap(o0 + dt); off = clamp(off, Math.max(0, o0 - s0), o0 + (d - s0 - e0) - 0.05); t.trimS = s0 + (off - o0); t.offset = off; }
        else { const end0 = o0 + (d - s0 - e0); let end = snap(end0 + dt); end = clamp(end, o0 + 0.05, end0 + e0); t.trimE = e0 - (end - end0); }
        el.style.left = t.offset / L * 100 + '%'; el.style.width = clipLen(t) / L * 100 + '%';
      };
      const up = () => {
        el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); el.classList.remove('drag');
        if (!moved) return;
        E.mastered = null; E.masterRes = null; if (E.mode === 'master') E.mode = 'mix';
        if (E.playing && !E.rec) seek(position()); render();
        toast(mode === 'move' ? `${t.name} moved to bar ${(t.offset / barSec() + 1).toFixed(2)}` : `${t.name} trimmed · ${clipLen(t).toFixed(2)} s`);
      };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
  });
}

/* ---------------- Phase 4: save / load projects to the account (Netlify Blobs via window.MSAPI) ---------------- */
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
function apiReady(why) {
  const api = window.MSAPI;
  if (!api || !api.online()) { banner('Saving projects and posting need the live app (Netlify backend) — this copy is offline.', true); return null; }
  if (!api.user()) { api.requireLogin(why); return null; }
  return api;
}
async function cloudSave(asNew) {
  const api = apiReady('Log in to save Studio projects to your account'); if (!api) return;
  if (!P.tracks.some(t => t.buffer)) { toast('Add some audio before saving'); return; }
  if (/^UNTITLED|^GRAND RONDE GOLD$/.test(P.name) || asNew) { const n = prompt('Project name', P.name); if (n === null) return; if (n.trim()) P.name = n.trim().slice(0, 40).toUpperCase(); }
  if (!P.cloudId || asNew) P.cloudId = rid();
  try {
    const tracks = [];
    for (const t of P.tracks) {
      if (t.buffer && !t.audioKey) { const blob = bufferToWavBlob(t.buffer); banner(`Uploading “${t.name}” audio (${(blob.size / 1048576).toFixed(1)} MB)…`); t.audioKey = await api.upload(blob, 'project', {}, f => banner(`Uploading “${t.name}” audio… ${Math.round(f * 100)}%`)); }
      tracks.push({ name: t.name, color: t.color, audio: t.buffer ? t.audioKey : null, offset: t.offset, trimS: t.trimS || 0, trimE: t.trimE || 0, fader: t.fader, pan: t.pan, mute: t.mute, solo: t.solo, fx: t.fx, fxPreset: t.fxPreset, src: t.src });
    }
    banner('Saving project…');
    await api.req('PUT', '/api/projects/' + P.cloudId, { name: P.name, bpm: P.bpm, key: P.key, master: P.master, loop: P.loop, click: P.click, tracks });
    banner(''); E.savedAt = Date.now(); render(); toast('Saved “' + P.name + '” to your account ✦');
  } catch (e) { banner('Save failed: ' + (e.message || e), true); }
}
async function cloudLoad(id) {
  const api = apiReady('Log in to open your projects'); if (!api) return;
  try {
    closeSheet(); banner('Opening project…');
    const { project: pj } = await api.req('GET', '/api/projects/' + id); const c = await ensureCtx();
    const bufs = [];
    for (let i = 0; i < pj.tracks.length; i++) { const t = pj.tracks[i]; if (!t.audio) { bufs.push(null); continue; } banner(`Downloading “${t.name}” (${i + 1}/${pj.tracks.length})…`); const ab = await api.fetchMedia(t.audio); bufs.push(await new Promise((res, rej) => { const p = c.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej); })); }
    if (E.rec) stopRecording(); if (E.playing) pause(); P.gen++;
    P.tracks.forEach(t => { if (t.n) try { t.n.mute.disconnect(); } catch (e) {} });
    P.name = pj.name; P.bpm = pj.bpm; P.key = pj.key || P.key; P.master = pj.master; P.loop = pj.loop; P.click = pj.click; P.demo = true; P.cloudId = pj.id;
    P.tracks = pj.tracks.map((s, i) => { const t = mkTrack(s.name, s.color || COLORS[i % COLORS.length]); t.fader = s.fader; t.pan = s.pan; t.mute = s.mute; t.solo = s.solo; if (s.fx) { t.fx = newFx(); voxCopyInto(t.fx, s.fx); t.fx.on = s.fx.on !== false; } t.fxPreset = s.fxPreset || 'Off'; return t; });
    P.tracks.forEach((t, i) => { const s = pj.tracks[i]; if (bufs[i]) { setTrackAudio(t, bufs[i], s.offset, s.src); t.trimS = s.trimS || 0; t.trimE = s.trimE || 0; t.audioKey = s.audio; } buildTrackNodes(t); });
    if (E.m) E.m.fader.gain.value = faderGain(P.master);
    E.mastered = null; E.masterRes = null; E.mode = 'mix'; E.pos = 0; banner(''); render(); toast('Opened “' + P.name + '” ✦');
  } catch (e) { banner('Couldn’t open that project: ' + (e.message || e), true); }
}
async function projectsSheet() {
  const api = apiReady('Log in to see your saved projects'); if (!api) return;
  openSheet(`<div class="grab"></div><div class="row" style="justify-content:space-between;margin-bottom:12px"><div class="wm gt" style="font-size:18px">MY PROJECTS</div><button class="ibtn" data-s="close">${ICO.x}</button></div><div id="projList" class="mut" style="font-size:13px">Loading…</div>`);
  try {
    const { projects } = await api.req('GET', '/api/projects'); const el = $('#projList'); if (!el) return;
    el.innerHTML = (projects.length ? projects.map(p => `<div class="projrow"><div style="min-width:0;flex:1"><b>${esc(p.name)}</b><div class="mut" style="font-size:11px">${p.tracks} tracks · ${p.bpm} BPM · saved ${new Date(p.updated).toLocaleString()}</div></div><button class="btn gold" style="padding:8px 14px;font-size:13px" data-s="pload" data-k="${esc(p.id)}">Open</button><button class="btn ghost" style="padding:8px 12px;font-size:13px" data-s="pdel" data-k="${esc(p.id)}">Delete</button></div>`).join('') : '<p>No saved projects yet — tap the cloud button in the Studio to save this one.</p>')
      + `<div class="row" style="margin-top:14px;gap:10px;flex-wrap:wrap"><button class="btn gold" data-s="save">Save current</button><button class="btn ghost" data-s="saveas">Save as new</button><button class="btn ghost" data-s="newproj">New project</button></div>`;
  } catch (e) { const el = $('#projList'); if (el) el.textContent = 'Couldn’t load projects: ' + e.message; }
}
async function postMix() {
  const api = window.MSAPI; if (!api || !api.online()) { banner('Posting needs the live app (Netlify backend).', true); return; }
  if (!api.user()) { api.requireLogin('Log in to post your track'); return; }
  try {
    banner('Rendering your mix for the feed…'); await new Promise(r => setTimeout(r, 30));
    const buf = E.mode === 'master' && E.mastered ? E.mastered : await renderMix(); const blob = bufferToWavBlob(buf); banner('');
    if (blob.size > 30 * 1048576) { banner('That mix is over 30 MB as WAV — trim it, or export and post an MP3/M4A from the feed instead.', true); return; }
    window.Social.compose({ file: new File([blob], fileBase() + '.wav', { type: 'audio/wav' }), title: P.name, bpm: P.bpm, key: P.key, dur: buf.duration, fromStudio: true });
  } catch (e) { banner('Couldn’t render the mix: ' + e.message, true); }
}

/* ---------------- Smart Master (melitia-master chain) ---------------- */
const STUDIO_DEFAULTS = JSON.parse(JSON.stringify(studio));
const MASTER_LOOKS = { Subtle: { label: 'Streaming Gold', note: '-14 LUFS · gentle' }, Balanced: { label: 'Radio Ready', note: '-11 LUFS · balanced' }, Loud: { label: 'Club Loud', note: '-9 LUFS · loud' } };
const MS = { intensity: 'Balanced', target: null, ceiling: -1, source: 'mix', busy: false, status: '' };
async function smartMasterBuffer(raw, intensity, overrides, onStatus) {
  Object.keys(STUDIO_DEFAULTS).forEach(k => { studio[k] = JSON.parse(JSON.stringify(STUDIO_DEFAULTS[k])); });
  const stereo = raw.numberOfChannels > 1 ? raw : monoToStereo(raw);
  onStatus('Listening to your mix…'); await yieldUI();
  const pre = normalizePeak(stereo, 0.89);
  const A = await smartAnalyze(stereo, pre); onStatus('Deciding what to fix…'); await yieldUI();
  const plan = smartDerive(A, intensity);
  Object.keys(plan.s).forEach(k => Object.assign(studio[k], plan.s[k]));
  if (overrides.ceiling != null) studio.lim.ceiling = overrides.ceiling;
  let target = overrides.target != null ? overrides.target : plan.target;
  let buf = pre, stats = null;
  if (studioActive()) { const r = await renderStudio(pre, studioSnapshot(), null, f => onStatus('Studio chain · ' + Math.round(f * 100) + '%')); buf = r.buffer; stats = r.stats; }
  const limOpt = { ultra: true, release: studio.lim.release }, ceiling = studio.lim.ceiling;
  onStatus('Loudness · limiting to ' + target + ' LUFS…'); await yieldUI();
  // same "loudest clean level" search as melitia-master's finishMaster()
  const ex = smartExcerpt(buf), eb = new AudioBuffer({ length: ex.L.length, numberOfChannels: 2, sampleRate: buf.sampleRate }); eb.copyToChannel(ex.L, 0); eb.copyToChannel(ex.R, 1);
  let lh = 0; const loss = (a, t) => Math.max(0, a.gainDb - (t - a.before.I)), run = t => { const a = autoMasterBuffer(eb, t, ceiling, Object.assign({}, limOpt, { lossHint: lh })); lh = loss(a, t); return a; };
  const asked = target; const a0 = run(target); let hint = loss(a0, target);
  if (a0.avgGrDb > plan.grCap + 0.2) {
    onStatus('Finding the loudest clean level…'); await yieldUI();
    let hi = target, lo = Math.max(-16, Math.min(target - 0.5, target - (a0.avgGrDb - plan.grCap))), best = lo, bestHint = 0;
    for (let k = 0; k < 3; k++) { const mid = (lo + hi) / 2; await yieldUI(); const a = run(mid); if (a.avgGrDb <= plan.grCap + 0.2) { best = mid; bestHint = loss(a, mid); lo = mid; } else hi = mid; }
    target = Math.round(best * 10) / 10; hint = bestHint;
  }
  onStatus('Final render at ' + target + ' LUFS…'); await yieldUI();
  const am = autoMasterBuffer(buf, target, ceiling, Object.assign({}, limOpt, { lossHint: hint }));
  const before = analyzeLoudness(stereo), after = analyzeLoudness(am.buffer);
  return { buffer: am.buffer, before, after, gainDb: am.gainDb, grDb: am.grDb, avgGrDb: am.avgGrDb, plan, target, asked, ceiling, stats, dither: studio.dither.on, ceq: JSON.parse(JSON.stringify(studio.ceq)) };
}
async function runMaster() {
  if (MS.busy) return; MS.busy = true; syncMasterUI();
  const st = s => { MS.status = s; const e = $('#mmStatus'); if (e) e.textContent = s; };
  try {
    await ensureCtx(); if (E.playing) pause();
    st('Rendering the mix…'); await yieldUI();
    const t = MS.source === 'mix' ? null : P.tracks.find(x => String(x.id) === MS.source);
    let raw = await renderMix(t || undefined);
    // float mix bus can exceed 0 dBFS without real clipping — give the analyser clean headroom first
    { let pk = 0; for (let c = 0; c < raw.numberOfChannels; c++) for (const v of raw.getChannelData(c)) if (Math.abs(v) > pk) pk = Math.abs(v); if (pk > 0.95) raw = normalizePeak(raw, 0.95); }
    const res = await smartMasterBuffer(raw, MS.intensity, { target: MS.target, ceiling: MS.ceiling }, st);
    E.mastered = res.buffer; E.masterRes = res; E.masterSrcName = t ? t.name + ' stem' : 'Full mix'; E.mode = 'master';
    st('Done ✦ Now playing B · Mastered — flip A/B to compare.');
    toast('Mastered ✦ ' + fmtL(res.after.I) + ' LUFS');
  } catch (e) { st('Master failed: ' + e.message); console.error(e); }
  MS.busy = false; syncMasterUI(); syncTransportUI();
}
function downloadMaster() {
  const r = E.masterRes; if (!r) return;
  const blob = r.dither ? bufferToWavBlobDither(r.buffer) : bufferToWavBlob(r.buffer);
  download(blob, fileBase() + '-melitia-master.wav'); toast('Master downloaded ✦');
}

/* ---------------- UI ---------------- */
function knobSvg(v) {
  const a = -135 + v * 270, rad = (a - 90) * Math.PI / 180, x = 22 + 14 * Math.cos(rad), y = 22 + 14 * Math.sin(rad), C = .75 * 2 * Math.PI * 18;
  return `<svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="18" fill="none" stroke="#2a2a2a" stroke-width="3" stroke-dasharray="${C} 999" transform="rotate(135 22 22)" stroke-linecap="round"/><circle class="kr" cx="22" cy="22" r="18" fill="none" stroke="url(#gold)" stroke-width="3" stroke-dasharray="${v * C} 999" transform="rotate(135 22 22)" stroke-linecap="round" style="filter:drop-shadow(0 0 3px #F4C430)"/><circle cx="22" cy="22" r="13" fill="#1a1a1a" stroke="#333"/><line class="kp" x1="22" y1="22" x2="${x}" y2="${y}" stroke="#F4C430" stroke-width="2.5" stroke-linecap="round"/></svg>`;
}
// knob bound to a param: data-k="trackId|path|min|max|step"
const KN = {};
function knob(key, label, v01, valText) { return `<div class="knob" data-sk="${esc(key)}" data-v="${v01}" role="slider" aria-label="${esc(label)}" aria-valuenow="${Math.round(v01 * 100)}">${knobSvg(v01)}<div class="kl">${esc(label)}</div><div class="kv">${esc(valText || '')}</div></div>`; }
const vfader = (key, v) => `<div class="fader" data-sk="${key}" data-v="${v}" role="slider" aria-label="fader"><div class="tr"><i style="height:${v * 100}%"></i></div><div class="cap" style="bottom:${v * 100}%"></div></div>`;
const trackById = id => P.tracks.find(t => String(t.id) === String(id));
const getPath = (o, p) => p.split('.').reduce((a, k) => a && a[k], o);
const setPath = (o, p, v) => { const k = p.split('.'), last = k.pop(); const tgt = k.reduce((a, x) => a[x], o); tgt[last] = v; };
// parameter definitions for FX knobs: [path, label, min, max, unit]
const FXP = {
  eq: [['eq.hpf', 'HPF', 20, 400, 'Hz'], ['eq.presence', 'PRESENCE', -6, 6, 'dB'], ['eq.air', 'AIR', -6, 6, 'dB']],
  comp: [['comp.thr', 'THRESH', -40, 0, 'dB'], ['comp.ratio', 'RATIO', 1, 10, ':1'], ['comp.makeup', 'MAKEUP', 0, 12, 'dB']],
  dess: [['dess.thr', 'THRESH', -30, 0, 'dB'], ['dess.max', 'DEPTH', 0, 12, 'dB']],
  gate: [['gate.thr', 'THRESH', -70, -20, 'dB'], ['gate.range', 'RANGE', 0, 30, 'dB']],
  warm: [['warm.drive', 'DRIVE', 0, 100, '%'], ['warm.mix', 'MIX', 0, 100, '%']],
  double: [['double.mix', 'MIX', 0, 60, '%'], ['double.width', 'WIDTH', 0, 100, '%']],
  verb: [['verb.mix', 'MIX', 0, 60, '%'], ['verb.size', 'SIZE', 0, 100, '%'], ['verb.decay', 'DECAY', 0, 100, '%']],
  delay: [['delay.mix', 'MIX', 0, 50, '%'], ['delay.time', 'TIME', 0, 100, '%'], ['delay.feedback', 'FEEDBACK', 0, 80, '%']],
};
const FXN = { eq: 'Vocal EQ', comp: 'Compressor', dess: 'De-esser', gate: 'Gate', warm: 'Warmth', double: 'Haas Doubler', verb: 'Reverb', delay: 'Delay' };
const fmtV = (v, u) => (Math.abs(v) >= 10 || u === '%' || u === 'Hz' ? Math.round(v) : v.toFixed(1)) + (u === ':1' ? ':1' : u === '%' ? '%' : ' ' + u);

function render(sub) {
  if (!E.mounted) return;
  const v = $('#view'); if (!v) return;
  v.innerHTML = studioHTML(); afterRender();
}
function studioHTML() {
  const L = viewLen(), bars = Math.round(L / barSec()), every = bars > 24 ? 4 : bars > 12 ? 2 : 1;
  const [ls, le] = loopRange();
  const masterB = E.mode === 'master' && E.mastered;
  return `<div class="wrap screen studio" style="max-width:1300px">
  <div class="hdr" style="margin-bottom:2px"><div class="row" style="min-width:0"><a href="#create" class="ibtn">${ICO.back}</a><div style="min-width:0"><div class="wm gt" style="font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(P.name)}</div><div class="mut" style="font-size:11px;margin-top:3px">${P.tracks.filter(t => t.buffer).length} of ${P.tracks.length} tracks loaded · ${E.ctx ? (E.worklets ? 'AudioWorklet engine' : 'Web Audio engine') : 'engine idle'}</div></div></div>
    <div class="row"><button class="ibtn" data-s="projects" title="My projects" aria-label="My projects">${ICO.folder}</button><button class="ibtn" data-s="save" title="Save project to your account" aria-label="Save project">${ICO.save}</button><button class="ibtn" data-s="post" title="Post this mix to the feed" aria-label="Post to feed">${ICO.post}</button><button class="ibtn sbtn-ex" data-s="export" title="Export mix as WAV" aria-label="Export mix">${ICO.dl}</button><button class="mmbtn" data-s="master">${ICO.crown} Melitia Master</button></div></div>
  <div id="engBanner" class="engbanner ${E.ctx && E.ctx.state === 'running' ? 'hide' : ''}"><span>✦ Tap to start the audio engine</span><button class="btn gold" data-s="start">Start Audio</button></div>
  <div id="msgBanner" class="engbanner msg hide"></div>
  <div class="transport card">
    <div class="tp"><button class="tbtn" data-s="stop" aria-label="Stop">${ICO.stop}</button><button class="tbtn tplay ${E.playing ? 'on' : ''}" data-s="play" aria-label="Play">${E.playing ? ICO.pause : ICO.play}</button><button class="tbtn rec ${E.rec ? 'on' : ''}" data-s="rec" aria-label="Record">${ICO.rec}</button></div>
    <div class="lcd"><div><span>TIME</span><b id="clock">00:00.0</b></div><div><span>BAR</span><b id="bar">1.1</b></div><button data-s="bpm" style="text-align:left"><span>BPM ✎</span><b>${P.bpm}</b></button><div><span>KEY</span><b>${P.key}</b></div></div>
    <div class="tp"><button class="chip ${P.click ? 'on' : ''}" data-s="click">♩ Click</button><button class="chip ${P.loop ? 'on' : ''}" data-s="loop">⟲ Loop</button><button class="chip abchip ${masterB ? 'on' : ''}" data-s="ab" ${E.mastered ? '' : 'disabled'} title="A = mix · B = mastered">${masterB ? 'B · Master' : 'A · Mix'}</button><button class="chip" data-s="addtrack">+ Track</button></div>
  </div>
  <div class="arr">
    <div class="tracks card" id="tracks">
      <div class="ruler" data-s="seek" id="ruler">${P.loop ? `<i class="loopband" style="left:${ls / L * 100}%;width:${(le - ls) / L * 100}%"></i>` : ''}${Array.from({ length: bars }, (_, i) => `<span>${i % every === 0 ? i + 1 : ''}</span>`).join('')}</div>
      ${P.tracks.map(t => laneHTML(t, L)).join('')}
      <div class="playhead" id="ph" style="left:118px"></div>
      ${masterB ? `<div class="abveil"><span class="badge">B · Mastered playback (${esc(E.masterSrcName)})</span></div>` : ''}
    </div>
    <div class="master card"><div class="lbl">MASTER</div><div class="meters"><div class="meter"><i id="mL" style="height:0%"></i></div><div class="meter"><i id="mR" style="height:0%"></i></div></div><div class="vslider" data-sk="master|fader" data-v="${P.master}" style="min-height:120px"><div class="fill" style="height:${P.master * 100}%"></div><div class="cap" style="bottom:${P.master * 100}%"></div></div><div class="lbl gt" id="mDb" style="font-family:ui-monospace,monospace">${faderDb(P.master)} dB</div></div>
  </div>
  <div class="mixer card"><div class="row" style="justify-content:space-between;margin-bottom:12px"><b style="font-size:14px">Mixer</b><span class="badge">VoxBox FX · Melitia Master DSP</span></div><div class="strips">${P.tracks.map(stripHTML).join('')}
    <div class="strip" style="border-color:#D4AF37;box-shadow:0 0 18px rgba(212,175,55,.15)"><div class="nm gt">MASTER</div><button class="fxbtn" data-s="master">MASTER FX</button><div class="mixrow">${vfader('master|fader', P.master)}<div class="meter" style="width:6px"><i data-lm="master" style="height:0%"></i></div></div><div class="db" data-db="master">${faderDb(P.master)} dB</div></div></div></div>
  <p class="proto">REAL WEB AUDIO ENGINE · DROP AUDIO ON A LANE, TAP “R” + ● TO RECORD · HOME/DISCOVER/AI/IM ARE STILL PHASE 1 MOCKUPS</p>
</div>`;
}
function laneHTML(t, L) {
  const has = !!t.buffer, w = has ? clipLen(t) / L * 100 : 0, x = has ? t.offset / L * 100 : 0;
  return `<div class="lane" data-lane="${t.id}"><div class="lh" data-s="trackmenu" data-t="${t.id}"><b><i style="color:${t.color}"></i><span class="tn">${esc(t.name)}</span></b><div class="ms"><button data-s="mute" data-t="${t.id}" class="${t.mute ? 'on' : ''}" aria-label="Mute">M</button><button data-s="solo" data-t="${t.id}" class="${t.solo ? 'on' : ''}" aria-label="Solo">S</button><button data-s="arm" data-t="${t.id}" class="${t.arm ? 'on rarm' : ''}" aria-label="Record arm">R</button></div></div>
  <div class="lt">${has ? `<div class="clip real" style="left:${x}%;width:${w}%;color:${t.color};background:linear-gradient(90deg,${t.color}22,${t.color}0d);box-shadow:inset 0 0 0 1px ${t.color}55"><span class="cl">${esc((t.src || t.name).toUpperCase().slice(0, 40))}</span><canvas data-wave="${t.id}"></canvas><i class="th l" data-trim="l" title="Drag to trim start"></i><i class="th r" data-trim="r" title="Drag to trim end"></i></div>` : `<button class="empty" data-s="import" data-t="${t.id}">${t.arm ? '● Armed — press record' : '＋ Tap to import audio · or drop a file · R to record'}</button>`}</div></div>`;
}
function stripHTML(t) {
  const vm = t.fx.verb.on ? t.fx.verb.mix / 60 : 0, tone = t.fx.eq.on ? clamp(t.fx.eq.presence / 12 + 0.5, 0, 1) : 0.5;
  const nfx = Object.keys(FXN).filter(k => t.fx[k] && t.fx[k].on).length;
  return `<div class="strip"><div class="nm" style="color:${t.color}">${esc(t.name.toUpperCase())}</div><div class="row">${knob(t.id + '|pan', 'PAN', t.pan, panTxt(t.pan))}${knob(t.id + '|fxsend', 'VERB', vm, Math.round(vm * 60) + '%')}</div>${knob(t.id + '|tone', 'TONE', tone, tone === 0.5 ? 'flat' : ((tone - 0.5) * 12).toFixed(1) + ' dB')}<button class="fxbtn ${nfx ? 'on' : ''}" data-s="fx" data-t="${t.id}">FX${nfx ? ' · ' + nfx : ''}</button><div class="mixrow">${vfader(t.id + '|fader', t.fader)}<div class="meter" style="width:6px"><i data-lm="${t.id}" style="height:0%"></i></div></div><div class="db" data-db="${t.id}">${faderDb(t.fader)} dB</div></div>`;
}
const panTxt = p => Math.abs(p - 0.5) < 0.01 ? 'C' : (p < 0.5 ? 'L' : 'R') + Math.round(Math.abs(p - 0.5) * 200);

function afterRender() {
  bindControls($('#view')); bindClips($('#view'));
  drawWaves(); drawPlayhead(); updateEngineBanner(); setBanner();
}
function drawWaves() {
  $$('canvas[data-wave]').forEach(cv => {
    const t = trackById(cv.dataset.wave); if (!t || !t.peaks) return;
    const r = cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(10, Math.round(r.width * dpr)), H = Math.max(10, Math.round(r.height * dpr)); cv.width = W; cv.height = H;
    const g = cv.getContext('2d'), grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#D4AF37'); grad.addColorStop(0.5, '#F4C430'); grad.addColorStop(1, '#BF953F');
    g.fillStyle = grad; g.shadowColor = 'rgba(244,196,48,.55)'; g.shadowBlur = 4 * dpr;
    const N = t.peaks.length, d = t.buffer.duration, p0 = Math.floor((t.trimS || 0) / d * N), p1 = Math.max(p0 + 1, Math.ceil((d - (t.trimE || 0)) / d * N)), n = p1 - p0, bw = Math.max(1, Math.round(1.5 * dpr)), gap = Math.max(1, Math.round(dpr));
    for (let x = 0; x < W; x += bw + gap) {
      const a = Math.floor(x / W * n), b = Math.max(a + 1, Math.floor((x + bw + gap) / W * n)); let m = 0; for (let i = a; i < b && i < n; i++) m = Math.max(m, t.peaks[p0 + i]);
      const h = Math.max(1, m * H * 0.92); g.fillRect(x, (H - h) / 2, bw, h);
    }
  });
}
function drawPlayhead() {
  const tr = $('#tracks'), ph = $('#ph'); if (!tr || !ph) return; const lt = $('.lt', tr); if (!lt) return;
  const p = position(), L = viewLen(); ph.style.left = (lt.offsetLeft + clamp(p / L, 0, 1) * lt.offsetWidth) + 'px';
  const c = $('#clock'); if (c) c.textContent = `${String(Math.floor(p / 60)).padStart(2, '0')}:${(p % 60).toFixed(1).padStart(4, '0')}`;
  const beats = p / spb(), br = $('#bar'); if (br) br.textContent = `${Math.floor(beats / 4) + 1}.${Math.floor(beats % 4) + 1}`;
}
const peakOf = an => { if (!an) return 0; const a = an._buf || (an._buf = new Float32Array(an.fftSize)); an.getFloatTimeDomainData(a); let m = 0; for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (v > m) m = v; } return m; };
const meterPct = pk => pk <= 1e-5 ? 0 : clamp((20 * Math.log10(pk) + 60) / 60 * 100, 0, 100);
const peakHold = {};
function setMeter(el, key, pk) { if (!el) return; const v = meterPct(pk); peakHold[key] = Math.max(v, (peakHold[key] || 0) - 2.2); el.style.height = peakHold[key] + '%'; el.classList.toggle('hot', pk > 0.98); }
function frame() {
  E.raf = requestAnimationFrame(frame);
  if (!E.mounted) return;
  drawPlayhead();
  if (!E.ctx) return;
  P.tracks.forEach(t => setMeter($(`[data-lm="${t.id}"]`), t.id, t.n ? peakOf(t.n.an) : 0));
  const l = peakOf(E.m.anL), r = peakOf(E.m.anR);
  setMeter($('#mL'), 'L', l); setMeter($('#mR'), 'R', r); setMeter($('[data-lm="master"]'), 'M', Math.max(l, r));
  const sheet = $('#sheet');
  if (sheet && !sheet.hidden && $('[data-mm]', sheet)) {
    const inn = peakOf(E.m.anIn), ms = $$('[data-mm]', sheet);
    setMeter(ms[0], 'iL', inn); setMeter(ms[1], 'iR', inn);
    if (ms[2]) ms[2].style.height = (E.masterRes && E.mode === 'master' && E.playing ? clamp(E.masterRes.avgGrDb != null ? E.masterRes.avgGrDb * 12 : E.masterRes.grDb * 8, 0, 100) : 0) + '%';
    setMeter(ms[3], 'oL', l); setMeter(ms[4], 'oR', r);
  }
}

/* ---- control binding ---- */
function bindControls(root) {
  $$('[data-sk]', root).forEach(el => {
    if (el._bound) return; el._bound = true;
    const isFader = el.classList.contains('fader') || el.classList.contains('vslider');
    let v = +el.dataset.v, sy = 0, sv = 0;
    const set = (nv, commit) => { v = clamp(nv, 0, 1); paint(el, v, isFader); onParam(el.dataset.sk, v, el, commit); };
    el.addEventListener('pointerdown', e => {
      el.setPointerCapture(e.pointerId); sy = e.clientY; sv = v;
      if (isFader) { const r = el.getBoundingClientRect(); set(1 - (e.clientY - r.top) / r.height); sv = v; }
      e.preventDefault();
    });
    el.addEventListener('pointermove', e => { if (!el.hasPointerCapture(e.pointerId)) return; if (isFader) { const r = el.getBoundingClientRect(); set(1 - (e.clientY - r.top) / r.height); } else set(sv + (sy - e.clientY) / 160); });
    el.addEventListener('pointerup', () => onParam(el.dataset.sk, v, el, true));
    el.addEventListener('dblclick', () => { const k = el.dataset.sk; const def = /\|pan$/.test(k) || /\|tone$/.test(k) ? 0.5 : /fader$/.test(k) ? 0.8 : null; if (def != null) set(def, true); });
    el.addEventListener('keydown', e => { if (e.key === 'ArrowUp' || e.key === 'ArrowRight') set(v + 0.02, true); if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') set(v - 0.02, true); });
    el.tabIndex = 0;
  });
}
function paint(el, v, isFader) {
  if (isFader) { const f = $('.tr i', el) || $('.fill', el), c = $('.cap', el); if (f) f.style.height = v * 100 + '%'; if (c) c.style.bottom = v * 100 + '%'; return; }
  const C = .75 * 2 * Math.PI * 18; $('.kr', el).setAttribute('stroke-dasharray', `${v * C} 999`);
  const a = (-135 + v * 270 - 90) * Math.PI / 180, l = $('.kp', el); l.setAttribute('x2', 22 + 14 * Math.cos(a)); l.setAttribute('y2', 22 + 14 * Math.sin(a));
  el.setAttribute('aria-valuenow', Math.round(v * 100));
}
function onParam(key, v, el, commit) {
  const [id, p, ...rest] = key.split('|'); const kv = el && $('.kv', el);
  if (id === 'master' && p === 'fader') { P.master = v; if (E.m) E.m.fader.gain.setTargetAtTime(faderGain(v), E.ctx.currentTime, 0.015); $$('[data-sk="master|fader"]').forEach(x => { if (x !== el) paint(x, v, true); x.dataset.v = v; }); const d = faderDb(v) + ' dB'; const md = $('#mDb'); if (md) md.textContent = d; const db = $('[data-db="master"]'); if (db) db.textContent = d; return; }
  if (id === 'mm') { // master panel knobs
    if (p === 'target') { MS.target = Math.round((-16 + v * 9) * 2) / 2; if (kv) kv.textContent = MS.target + ' LUFS'; }
    if (p === 'ceiling') { MS.ceiling = Math.round((-3 + v * 2.9) * 10) / 10; if (kv) kv.textContent = MS.ceiling.toFixed(1) + ' dBTP'; }
    return;
  }
  const t = trackById(id); if (!t) return;
  if (p === 'fader') { t.fader = v; applyMix(t); const d = $(`[data-db="${t.id}"]`); if (d) d.textContent = faderDb(v) + ' dB'; return; }
  if (p === 'pan') { t.pan = v; applyMix(t); if (kv) kv.textContent = panTxt(v); return; }
  if (p === 'fxsend') { const mix = Math.round(v * 60); t.fx.verb.mix = mix; t.fx.verb.on = mix > 0; t.fx.on = true; if (kv) kv.textContent = mix + '%'; rebuildSoon(t); return; }
  if (p === 'tone') { const d = (v - 0.5) * 12; t.fx.eq.on = Math.abs(d) > 0.2 || t.fx.eq.hpf > 25; t.fx.eq.presence = d; t.fx.eq.air = d * 0.7; t.fx.on = true; if (kv) kv.textContent = Math.abs(d) <= 0.2 ? 'flat' : d.toFixed(1) + ' dB'; if (commit) rebuildSoon(t); return; }
  if (p === 'fx') { const path = rest[0], def = Object.values(FXP).flat().find(d => d[0] === path); if (!def) return; const val = def[2] + v * (def[3] - def[2]); setPath(t.fx, path, def[4] === ':1' ? Math.round(val * 10) / 10 : Math.round(val * 10) / 10); t.fx.on = true; t.fxPreset = 'Custom'; if (kv) kv.textContent = fmtV(val, def[4]); rebuildSoon(t); }
}

/* ---- banners ---- */
let msg = { text: '', err: false };
function banner(text, err) { msg = { text, err: !!err }; setBanner(); if (text && !err && !E.mounted) toast(text); }
function setBanner() { const b = $('#msgBanner'); if (!b) return; b.textContent = msg.text; b.classList.toggle('hide', !msg.text); b.classList.toggle('err', msg.err); if (msg.err) { clearTimeout(b._t); b._t = setTimeout(() => { msg.text = ''; setBanner(); }, 9000); } }
function updateEngineBanner() { const b = $('#engBanner'); if (b) b.classList.toggle('hide', !!(E.ctx && E.ctx.state === 'running')); }
function syncTransportUI() {
  const pb = $('[data-s="play"]'); if (pb) { pb.classList.toggle('on', E.playing); pb.innerHTML = E.playing ? ICO.pause : ICO.play; }
  const rb = $('[data-s="rec"]'); if (rb) rb.classList.toggle('on', !!E.rec);
  const ab = $('[data-s="ab"]'); if (ab) { ab.disabled = !E.mastered; ab.classList.toggle('on', E.mode === 'master' && !!E.mastered); ab.textContent = E.mode === 'master' && E.mastered ? 'B · Master' : 'A · Mix'; }
  const sheetAB = $$('[data-s="abset"]'); sheetAB.forEach(x => x.classList.toggle('on', (x.dataset.m === 'master') === (E.mode === 'master')));
  const tr = $('#tracks'); if (tr) { const veil = $('.abveil', tr); if (E.mode === 'master' && E.mastered && !veil) tr.insertAdjacentHTML('beforeend', `<div class="abveil"><span class="badge">B · Mastered playback (${esc(E.masterSrcName)})</span></div>`); if (!(E.mode === 'master' && E.mastered) && veil) veil.remove(); }
}

/* ---- sheets ---- */
function openSheet(html) { const s = $('#sheet'), old = !s.hidden && $('.pan', s), st = old ? old.scrollTop : 0; s.innerHTML = `<div class="pan" role="dialog">${html}</div>`; s.hidden = false; const pn = $('.pan', s); if (old) { pn.style.animation = 'none'; pn.scrollTop = st; } bindControls(s); }
function closeSheet() { const s = $('#sheet'); if (!s) return; s.hidden = true; s.innerHTML = ''; if (/^#studio\/master/.test(location.hash)) history.replaceState(null, '', '#studio'); }
function trackMenu(t) {
  openSheet(`<div class="grab"></div><div class="row" style="justify-content:space-between;margin-bottom:14px"><div><div class="wm gt" style="font-size:18px">${esc(t.name.toUpperCase())}</div><div class="mut" style="font-size:12px">${t.buffer ? esc(t.src) + ' · ' + clipLen(t).toFixed(1) + ' s' + ((t.trimS || t.trimE) ? ' (trimmed)' : '') + ' · ' + t.buffer.numberOfChannels + ' ch' : 'Empty track'}</div></div><button class="ibtn" data-s="close">${ICO.x}</button></div>
  <div class="menu">
    <button class="btn gold" data-s="import" data-t="${t.id}">Import audio file</button>
    <button class="btn ghost" data-s="armrec" data-t="${t.id}">● Record into this track</button>
    <button class="btn ghost" data-s="fx" data-t="${t.id}">FX inserts (VoxBox)</button>
    <button class="btn ghost" data-s="rename" data-t="${t.id}">Rename</button>
    ${t.buffer ? `<button class="btn ghost" data-s="clear" data-t="${t.id}">Clear audio</button>` : ''}
    ${P.tracks.length > 1 ? `<button class="btn ghost danger" data-s="delete" data-t="${t.id}">Delete track</button>` : ''}
  </div>`);
}
function fxSheet(t) {
  const sec = k => { const on = t.fx[k] && t.fx[k].on; return `<div class="fxcard ${on ? 'on' : ''}"><div class="row" style="justify-content:space-between"><b>${FXN[k]}</b><button class="chip ${on ? 'on' : ''}" data-s="fxtog" data-t="${t.id}" data-k="${k}">${on ? 'On' : 'Off'}</button></div>
    ${k === 'verb' ? `<div class="chips" style="margin:8px 0">${['plate', 'hall', 'room'].map(m => `<button class="chip ${t.fx.verb.mode === m ? 'on' : ''}" data-s="verbmode" data-t="${t.id}" data-k="${m}">${m}</button>`).join('')}</div>` : ''}
    <div class="knobrow">${FXP[k].map(([path, label, mn, mx, u]) => { const val = +getPath(t.fx, path); return knob(`${t.id}|fx|${path}`, label, clamp((val - mn) / (mx - mn), 0, 1), fmtV(val, u)); }).join('')}</div></div>`; };
  openSheet(`<div class="grab"></div><div class="row" style="justify-content:space-between;margin-bottom:12px"><div><div class="wm gt" style="font-size:18px">VOXBOX FX · ${esc(t.name.toUpperCase())}</div><div class="mut" style="font-size:12px">Melitia Master processors · live on this track</div></div><button class="ibtn" data-s="close">${ICO.x}</button></div>
  <div class="chips" style="margin-bottom:12px;flex-wrap:wrap">${Object.keys(VOX_PRESETS).map(k => `<button class="chip ${t.fxPreset === k ? 'on' : ''}" data-s="fxpreset" data-t="${t.id}" data-k="${k}">${esc(VOX_PRESETS[k].label)}</button>`).join('')}</div>
  <div class="fxgrid">${Object.keys(FXN).map(sec).join('')}</div>
  <div class="notice" style="margin-top:12px">✦ Original in-browser processors from Melitia Master (EQ, de-esser, compressor, gate, warmth, Haas doubler, plate/hall/room reverb, vintage delay). Changes are heard live and included in Export.</div>`);
}
function eqCurveSVG(res) {
  const W = 400, H = 150, sr = 48000; let path = '';
  if (res && res.ceq && res.ceq.on) {
    const cs = MMS.CEQ_BANDS.map((b, i) => MMS.coefs(b.t, b.f, sr, b.q, res.ceq['g' + i] || 0));
    for (let x = 0; x <= W; x += 4) { const f = 20 * Math.pow(1000, x / W); let d = 0; cs.forEach(c => d += MMS.magDb(c, f, sr)); const y = H / 2 - clamp(d, -6, 6) / 6 * (H / 2 - 12); path += (x ? 'L' : 'M') + x + ' ' + y.toFixed(1); }
  } else path = `M0 ${H / 2} L${W} ${H / 2}`;
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><linearGradient id="eqf2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F4C430" stop-opacity=".4"/><stop offset="1" stop-color="#D4AF37" stop-opacity="0"/></linearGradient></defs>${[30, 75, 120].map(y => `<line x1="0" x2="${W}" y1="${y}" y2="${y}" stroke="#222"/>`).join('')}${[100, 200, 300].map(x => `<line y1="0" y2="${H}" x1="${x}" x2="${x}" stroke="#1d1d1d"/>`).join('')}<path d="${path} L${W} ${H} L0 ${H}Z" fill="url(#eqf2)"/><path d="${path}" fill="none" stroke="url(#gold)" stroke-width="2.5" style="filter:drop-shadow(0 0 5px #F4C430)"/><text x="6" y="144" fill="#777" font-size="10">20Hz</text><text x="190" y="144" fill="#777" font-size="10">630Hz</text><text x="360" y="144" fill="#777" font-size="10">20kHz</text><text x="6" y="14" fill="#9A968C" font-size="10">${res && res.ceq && res.ceq.on ? 'Corrective EQ applied' : res ? 'Corrective EQ: flat (not needed)' : 'Corrective EQ appears after mastering'}</text></svg>`;
}
function masterSheet() {
  const r = E.masterRes, srcs = P.tracks.filter(t => t.buffer);
  const tgt = MS.target != null ? MS.target : { Subtle: -14, Balanced: -11, Loud: -9 }[MS.intensity];
  openSheet(`<div class="grab"></div>
  <div class="row" style="justify-content:space-between;margin-bottom:14px"><div class="row"><span class="mmbtn" style="padding:8px">${ICO.crown}</span><div><div class="wm gt" style="font-size:18px">MELITIA MASTER</div><div class="mut" style="font-size:12px">Smart Master chain · inside Militia Studio</div></div></div><button class="ibtn" data-s="close">${ICO.x}</button></div>
  <div class="mut" style="font-size:11px;letter-spacing:.14em;margin-bottom:6px">SOURCE</div>
  <div class="chips" style="margin-bottom:12px;flex-wrap:wrap"><button class="chip ${MS.source === 'mix' ? 'on' : ''}" data-s="mmsrc" data-k="mix">Full mix</button>${srcs.map(t => `<button class="chip ${MS.source === String(t.id) ? 'on' : ''}" data-s="mmsrc" data-k="${t.id}">${esc(t.name)} stem</button>`).join('')}</div>
  <div class="mut" style="font-size:11px;letter-spacing:.14em;margin-bottom:6px">LOOK</div>
  <div class="chips" style="margin-bottom:14px;flex-wrap:wrap">${Object.keys(MASTER_LOOKS).map(k => `<button class="chip ${MS.intensity === k ? 'on' : ''}" data-s="mmlook" data-k="${k}">${MASTER_LOOKS[k].label} <small class="mut">${MASTER_LOOKS[k].note}</small></button>`).join('')}</div>
  <div class="mm-grid">
    <div class="card eq">${eqCurveSVG(r)}</div>
    <div class="card" style="padding:14px;display:flex;gap:14px;align-items:flex-end;justify-content:center">
      ${['IN L', 'IN R', 'GR', 'OUT L', 'OUT R'].map(l => `<div style="text-align:center"><div class="meter" style="height:150px;width:12px;margin:0 auto"><i data-mm style="height:0%"></i></div><div class="mut" style="font-size:9px;margin-top:6px;letter-spacing:.1em">${l}</div></div>`).join('')}
    </div>
  </div>
  <div class="card lufs" style="margin-top:14px">
    <div><b class="gt">${r ? fmtL(r.before.I) : '–'}</b><span>BEFORE LUFS</span></div>
    <div><b class="gt" id="lufs">${r ? fmtL(r.after.I) : '–'}</b><span>LUFS-I</span></div>
    <div><b class="gt">${r ? fmtL(r.after.TP) : '–'}</b><span>TRUE PEAK</span></div>
    <div><b class="gt">${r && isFinite(r.after.LRA) ? r.after.LRA.toFixed(1) : '–'}</b><span>LRA</span></div>
    <div><b class="gt">${r ? r.grDb.toFixed(1) : '–'}</b><span>LIMITER dB</span></div>
  </div>
  <div class="card knobrow" style="margin-top:14px">${knob('mm|target', 'TARGET', clamp((tgt + 16) / 9, 0, 1), (MS.target != null ? '' : 'auto ') + tgt + ' LUFS')}${knob('mm|ceiling', 'CEILING', clamp((MS.ceiling + 3) / 2.9, 0, 1), MS.ceiling.toFixed(1) + ' dBTP')}</div>
  <div class="row" style="margin-top:16px;gap:10px;flex-wrap:wrap"><button class="btn gold" style="flex:1;min-width:200px" data-s="runmaster" ${MS.busy ? 'disabled' : ''}>${ICO.crown.replace('<svg', '<svg style="width:18px;height:18px;stroke:#0A0A0A;fill:none;stroke-width:2.2"')} ${MS.busy ? 'Mastering…' : 'Master My Track'}</button>
    <div class="abtoggle"><button class="${E.mode !== 'master' ? 'on' : ''}" data-s="abset" data-m="mix">A · Mix</button><button class="${E.mode === 'master' ? 'on' : ''}" data-s="abset" data-m="master" ${E.mastered ? '' : 'disabled'}>B · Master</button></div>
    <button class="btn ghost" data-s="mmplay">${E.playing ? '❚❚ Pause' : '▶ Play'}</button>
    <button class="btn ghost" data-s="mmdl" ${r ? '' : 'disabled'}>${ICO.dl.replace('<svg', '<svg style="width:16px;height:16px;stroke:#F4C430;fill:none;stroke-width:2"')} Download</button></div>
  <div class="notice" id="mmStatus" style="margin-top:12px">${esc(MS.status || 'Runs the real Melitia Master Smart chain: analysis → Clean-Up / Corrective EQ / Dynamic EQ / De-esser / 3-band / Glue → Ultra Limiter → TPDF dither on download.')}</div>
  ${r ? `<div class="card" style="margin-top:12px;padding:12px 14px;font-size:12.5px"><b class="gt">What it found</b><ul class="mmlist">${r.plan.found.map(x => `<li>${esc(x)}</li>`).join('')}</ul><b class="gt">What it did</b><ul class="mmlist">${r.plan.fix.map(x => `<li>${esc(x)}</li>`).join('')}</ul>${r.target !== r.asked ? `<div class="mut">Held back to ${r.target} LUFS (from ${r.asked}) to stay clean.</div>` : ''}</div>` : ''}`);
}
function syncMasterUI() { const s = $('#sheet'); if (s && !s.hidden && $('[data-s="runmaster"]', s)) masterSheet(); }

/* ---- click handling ---- */
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-s]'); if (!el) return;
  if (!E.mounted && !el.closest('#sheet')) return;
  const s = el.dataset.s, t = el.dataset.t ? trackById(el.dataset.t) : null;
  if (s === 'trackmenu' && e.target.closest('.ms')) return;
  e.preventDefault();
  switch (s) {
    case 'start': await ensureCtx(); render(); toast('Audio engine on ✦'); break;
    case 'play': if (E.playing) pause(); else await play(); break;
    case 'stop': if (E.rec) stopRecording(); stop(); break;
    case 'rec': if (E.rec) { pause(); } else { await startRecording(); } break;
    case 'click': P.click = !P.click; el.classList.toggle('on', P.click); await ensureCtx(); if (P.click && E.playing) { E.lastClick = E.ctx.currentTime; } break;
    case 'loop': P.loop = !P.loop; if (E.playing) { const p = position(); E.playing = false; clearInterval(E.timer); stopSources(); E.pos = p; render(); await play(); } else render(); break;
    case 'ab': await setMode(E.mode === 'master' ? 'mix' : 'master'); break;
    case 'abset': await setMode(el.dataset.m); break;
    case 'bpm': { const v = prompt('Tempo (BPM)', P.bpm); const n = +v; if (v != null && n >= 40 && n <= 240) { P.bpm = Math.round(n); render(); } break; }
    case 'addtrack': { const n = P.tracks.length; const tr = mkTrack('Track ' + (n + 1), COLORS[n % COLORS.length]); P.tracks.push(tr); if (E.ctx) buildTrackNodes(tr); render(); break; }
    case 'mute': t.mute = !t.mute; applyAllMix(); el.classList.toggle('on', t.mute); break;
    case 'solo': t.solo = !t.solo; applyAllMix(); el.classList.toggle('on', t.solo); break;
    case 'arm': { const was = t.arm; P.tracks.forEach(x => x.arm = false); t.arm = !was; render(); if (t.arm) toast(t.name + ' armed — press ● to record'); break; }
    case 'armrec': closeSheet(); P.tracks.forEach(x => x.arm = false); t.arm = true; render(); await startRecording(); break;
    case 'import': closeSheet(); pickFile(t); break;
    case 'trackmenu': trackMenu(t); break;
    case 'fx': fxSheet(t); break;
    case 'rename': { const v = prompt('Track name', t.name); if (v && v.trim()) { t.name = v.trim().slice(0, 24); } closeSheet(); render(); break; }
    case 'clear': if (E.playing) pause(); t.buffer = null; t.peaks = null; t.src = ''; E.mastered = null; E.masterRes = null; E.mode = 'mix'; closeSheet(); render(); break;
    case 'delete': if (E.playing) pause(); if (t.n) { try { t.n.mute.disconnect(); } catch (x) {} } P.tracks = P.tracks.filter(x => x !== t); closeSheet(); render(); break;
    case 'fxtog': { const k = el.dataset.k; t.fx[k].on = !t.fx[k].on; t.fx.on = true; t.fxPreset = 'Custom'; rebuildFx(t); fxSheet(t); render(); break; }
    case 'verbmode': t.fx.verb.mode = el.dataset.k; t.fx.verb.on = true; rebuildFx(t); fxSheet(t); break;
    case 'fxpreset': { const k = el.dataset.k; const keep = { verbMix: t.fx.verb }; t.fx = newFx(); if (k === 'Off') { t.fx.on = true; } else { voxCopyInto(t.fx, VOX_PRESETS[k]); t.fx.on = true; } t.fxPreset = k; rebuildFx(t); fxSheet(t); render(); toast(VOX_PRESETS[k].label + ' on ' + t.name); break; }
    case 'close': closeSheet(); break;
    case 'master': masterSheet(); break;
    case 'mmsrc': MS.source = el.dataset.k; masterSheet(); break;
    case 'mmlook': MS.intensity = el.dataset.k; MS.target = null; masterSheet(); break;
    case 'runmaster': await runMaster(); break;
    case 'mmplay': if (E.playing) pause(); else await play(); masterSheet(); break;
    case 'mmdl': downloadMaster(); break;
    case 'export': await ensureCtx(); await exportMix(); break;
    case 'save': closeSheet(); await cloudSave(false); break;
    case 'saveas': closeSheet(); await cloudSave(true); break;
    case 'projects': await projectsSheet(); break;
    case 'pload': await cloudLoad(el.dataset.k); break;
    case 'pdel': if (confirm('Delete this saved project?')) { try { await window.MSAPI.req('DELETE', '/api/projects/' + el.dataset.k); if (P.cloudId === el.dataset.k) P.cloudId = null; toast('Project deleted'); } catch (x) { toast(x.message); } await projectsSheet(); } break;
    case 'post': await ensureCtx(); await postMix(); break;
    case 'newproj': closeSheet(); P.cloudId = null; location.hash = '#studio/new'; break;
    case 'seek': { await ensureCtx(); const lt = $('#tracks .lt'), r = lt.getBoundingClientRect(); seek(clamp((e.clientX - r.left) / r.width, 0, 1) * viewLen()); break; }
  }
});
async function setMode(m) {
  if (m === 'master' && !E.mastered) return;
  const was = E.playing, p = position(); if (was) { E.playing = false; clearInterval(E.timer); stopSources(); }
  E.mode = m; E.pos = p; syncTransportUI(); if (was) await play();
  toast(m === 'master' ? 'B · Mastered' : 'A · Original mix');
}
// drag & drop audio onto lanes
document.addEventListener('dragover', e => { if (!E.mounted) return; const l = e.target.closest && e.target.closest('.lane, #tracks'); if (l) { e.preventDefault(); $$('.lane.drop').forEach(x => x.classList.remove('drop')); const ln = e.target.closest('.lane'); if (ln) ln.classList.add('drop'); } });
document.addEventListener('dragleave', e => { if (e.target.closest && e.target.closest('.lane')) e.target.closest('.lane').classList.remove('drop'); });
document.addEventListener('drop', async e => {
  if (!E.mounted) return; const l = e.target.closest && e.target.closest('.lane, #tracks'); if (!l) return; e.preventDefault();
  $$('.lane.drop').forEach(x => x.classList.remove('drop'));
  const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (!f) return;
  let t = l.classList.contains('lane') ? trackById(l.dataset.lane) : (P.tracks.find(x => !x.buffer));
  if (!t) { t = mkTrack('Track ' + (P.tracks.length + 1), COLORS[P.tracks.length % COLORS.length]); P.tracks.push(t); }
  await ensureCtx(); if (!t.n) buildTrackNodes(t); await importInto(t, f);
});
document.addEventListener('keydown', e => { if (!E.mounted || e.target.matches('input,textarea')) return; if (e.code === 'Space') { e.preventDefault(); E.playing ? pause() : play(); } });
window.addEventListener('resize', () => { if (E.mounted) { drawWaves(); drawPlayhead(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden && E.rec) pause(); });

/* ---------------- public API for app.js router ---------------- */
let demoP = null;
window.Studio = {
  html: () => studioHTML(),
  async mount(sub) {
    E.mounted = true;
    if (sub === 'new') { P.gen++; P.cloudId = null; if (E.playing) pause(); P.tracks.forEach(t => { if (t.n) try { t.n.mute.disconnect(); } catch (e) {} }); emptyProject('UNTITLED PROJECT'); E.mastered = null; E.masterRes = null; E.mode = 'mix'; E.pos = 0; P.demo = true; if (E.ctx) P.tracks.forEach(buildTrackNodes); history.replaceState(null, '', '#studio'); }
    if (!P.demo && !demoP) { demoP = buildDemo().then(() => { if (E.ctx) P.tracks.forEach(t => rebuildFx(t)); render(); }).catch(err => console.warn('demo', err)); }
    render();
    if (sub === 'record') { P.tracks.forEach(x => x.arm = false); const v = P.tracks.find(x => /vocal/i.test(x.name)) || P.tracks[P.tracks.length - 1]; v.arm = true; render(); banner('🎙️ ' + v.name + ' is armed — tap ● to record (your iPad will ask for the mic).'); history.replaceState(null, '', '#studio'); }
    if (sub === 'import') { banner('Tap an empty lane (or a track name › Import) to pick an audio file — or drag one onto a lane.'); history.replaceState(null, '', '#studio'); }
    if (sub === 'master') masterSheet();
    cancelAnimationFrame(E.raf); E.raf = requestAnimationFrame(frame);
  },
  unmount() { if (!E.mounted) return; E.mounted = false; if (E.rec) stopRecording(); pause(); cancelAnimationFrame(E.raf); const s = $('#sheet'); if (s && !s.hidden) closeSheet(); },
  closeSheet,
  /** Phase 3a: replace the project with rendered tracks (used by the From-My-Sounds beat builder).
      spec = { name, bpm, key, loop, tracks: [{ name, buffer: AudioBuffer, src, fader, pan, fx: {verb:{…}, eq:{…}} }] } */
  async loadProject(spec) {
    await ensureCtx();
    if (E.rec) stopRecording(); if (E.playing) pause();
    P.gen++;
    P.tracks.forEach(t => { if (t.n) try { t.n.mute.disconnect(); } catch (e) {} });
    P.name = String(spec.name || 'MY SOUNDS BEAT').slice(0, 40); P.bpm = clamp(Math.round(spec.bpm) || 92, 40, 240);
    P.key = String(spec.key || P.key).replace('#', '♯'); P.loop = spec.loop !== false; P.demo = true;
    P.tracks = (spec.tracks || []).map((s, i) => {
      const t = mkTrack(String(s.name || 'Track ' + (i + 1)).slice(0, 24), s.color || COLORS[i % COLORS.length]);
      if (s.fader != null) t.fader = clamp(s.fader, 0, 1); if (s.pan != null) t.pan = clamp(s.pan, 0, 1);
      if (s.fx) { for (const k of Object.keys(s.fx)) if (t.fx[k] && typeof t.fx[k] === 'object') Object.assign(t.fx[k], s.fx[k]); t.fxPreset = 'Custom'; }
      return t;
    });
    E.mastered = null; E.masterRes = null; E.mode = 'mix'; E.pos = 0;
    P.tracks.forEach((t, i) => { const s = spec.tracks[i]; if (s.buffer) setTrackAudio(t, s.buffer, s.offset || 0, s.src || ''); buildTrackNodes(t); });
    if (E.mounted) render();
    return P;
  },
  ensureCtx,
  ctx: () => E.ctx,
  cloudSave, cloudLoad,
  _debug: { clipLen, E, P, MS, loopRange, renderMix, smartMasterBuffer, setTrackAudio, ensureCtx, play, pause, exportMix, runMaster, position },
};
})();
