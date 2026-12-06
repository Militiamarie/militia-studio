/* ============================================================================
   MILITIA STUDIO — Vault DSP (pure JS, no Web Audio needed; runs in browser or Node)
   Client-side sample analysis + time-stretch / pitch tools for the
   "From My Sounds" beat builder. Everything here is an ESTIMATE:
   - BPM: spectral-flux onset envelope → comb-filtered autocorrelation with a mild
     hip-hop tempo prior, then snapped to a whole number of 4/4 bars when the
     file looks like a loop. Half/double-time confusion is possible (e.g. 70 vs 140).
   - Key: peak-picked chroma (80 Hz–2.1 kHz) correlated against Krumhansl–Kessler
     major/minor profiles. Relative major/minor (e.g. Am vs C) is the most common miss.
   - Percussive vs tonal, tag and one-shot type: heuristics from spectral flatness,
     chroma peakiness, zero-crossing rate, spectral centroid, onset density and
     the file name. Users can correct BPM, key and tag in the UI.
   ============================================================================ */
(function (G) {
'use strict';
const KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const KS_MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KS_MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/* ---------- FFT (radix-2, in place) ---------- */
const twiddle = {};
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  let tw = twiddle[n]; if (!tw) { tw = twiddle[n] = { c: new Float64Array(n / 2), s: new Float64Array(n / 2) }; for (let k = 0; k < n / 2; k++) { tw.c[k] = Math.cos(-2 * Math.PI * k / n); tw.s[k] = Math.sin(-2 * Math.PI * k / n); } }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, step = n / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < half; k++) {
      const wr = tw.c[k * step], wi = tw.s[k * step], a = i + k, b = a + half;
      const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
}
const hann = n => { const w = new Float32Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n); return w; };
/** magnitude spectrogram frames (array of Float32Array of n/2 bins) */
function stft(x, n, hop, maxFrames) {
  const w = hann(n), frames = [], re = new Float64Array(n), im = new Float64Array(n);
  for (let s = 0; s + n <= x.length && frames.length < (maxFrames || 1e9); s += hop) {
    for (let i = 0; i < n; i++) { re[i] = x[s + i] * w[i]; im[i] = 0; }
    fft(re, im); const m = new Float32Array(n / 2); for (let k = 0; k < n / 2; k++) m[k] = Math.hypot(re[k], im[k]); frames.push(m);
  }
  return frames;
}

/* ---------- utilities ---------- */
function mixMono(chs) { const n = chs[0].length, out = new Float32Array(n); for (const c of chs) for (let i = 0; i < n; i++) out[i] += c[i] / chs.length; return out; }
/** box-prefiltered linear resampler (good enough for analysis) */
function resample(x, srIn, srOut) {
  if (srIn === srOut) return Float32Array.from(x);
  const r = srIn / srOut, k = Math.max(1, Math.floor(r)); let y = x;
  if (k > 1) { y = new Float32Array(x.length); let acc = 0; for (let i = 0; i < x.length; i++) { acc += x[i]; if (i >= k) acc -= x[i - k]; y[i] = acc / Math.min(k, i + 1); } }
  const n = Math.floor(x.length / r), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { const p = i * r, a = Math.floor(p), f = p - a; out[i] = (y[a] || 0) * (1 - f) + (y[a + 1] || 0) * f; }
  return out;
}
/** plain linear-interpolation resample by rate (rate>1 = faster/higher) — used for pitch shifting */
function resampleRate(x, rate) { const n = Math.max(1, Math.floor(x.length / rate)), out = new Float32Array(n); for (let i = 0; i < n; i++) { const p = i * rate, a = Math.floor(p), f = p - a; out[i] = (x[a] || 0) * (1 - f) + (x[a + 1] || 0) * f; } return out; }
const median = a => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
function pearson(a, b) { const n = a.length; let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; } ma /= n; mb /= n; let s = 0, sa = 0, sb = 0; for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; s += x * y; sa += x * x; sb += y * y; } return s / Math.sqrt(sa * sb + 1e-12); }

/* ---------- onset envelope (log spectral flux) ---------- */
function onsetEnvelope(x, sr) {
  const n = 1024, hop = 128, frames = stft(x, n, hop), env = new Float32Array(frames.length);
  let prev = null;
  for (let f = 0; f < frames.length; f++) {
    const m = frames[f]; let s = 0; const L = new Float32Array(m.length);
    for (let k = 1; k < m.length; k++) { L[k] = Math.log1p(100 * m[k]); if (prev) { const d = L[k] - prev[k]; if (d > 0) s += d; } }
    env[f] = s; prev = L;
  }
  // remove slow trend (moving mean over ~0.4 s) and half-wave rectify
  const fps = sr / hop, W = Math.max(1, Math.round(0.4 * fps)), out = new Float32Array(env.length); let acc = 0;
  for (let i = 0; i < env.length; i++) { acc += env[i]; if (i >= W) acc -= env[i - W]; const mean = acc / Math.min(W, i + 1); out[i] = Math.max(0, env[i] - mean); }
  return { env: out, fps, frames };
}
function pickOnsets(env, fps, maxN) {
  const on = []; let mx = 0; for (const v of env) mx = Math.max(mx, v); if (mx <= 0) return on;
  const minGap = Math.round(0.07 * fps), W = Math.round(0.15 * fps);
  for (let i = 1; i < env.length - 1; i++) {
    if (env[i] < 0.12 * mx || env[i] < env[i - 1] || env[i] < env[i + 1]) continue;
    let loc = 0, c = 0; for (let j = Math.max(0, i - W); j < Math.min(env.length, i + W); j++) { loc += env[j]; c++; }
    if (env[i] < 1.4 * loc / c) continue;
    if (on.length && i - on[on.length - 1].i < minGap) { if (env[i] > on[on.length - 1].v) on[on.length - 1] = { i, v: env[i] }; continue; }
    on.push({ i, v: env[i] });
  }
  return on.slice(0, maxN || 512).map(o => o.i / fps);
}

/* ---------- tempo (estimate) ---------- */
let MINOR_BIAS = 0.06;
let OCT_C = 112, OCT_S = 0.6, OCT_W = 0.8;
function estimateTempo(env, fps, dur, loopish) {
  const lagMin = Math.floor(fps * 60 / 200), lagMax = Math.min(env.length - 2, Math.ceil(fps * 60 / 55));
  if (lagMax <= lagMin + 2) return { bpm: null, conf: 0 };
  const N = env.length, ac = new Float32Array(lagMax * 4 + 2);
  for (let L = 1; L < ac.length && L < N; L++) { let s = 0; for (let i = 0; i + L < N; i++) s += env[i] * env[i + L]; ac[L] = s / (N - L); }
  const acAt = l => { const a = Math.floor(l), f = l - a; return a + 1 < ac.length ? ac[a] * (1 - f) + ac[a + 1] * f : 0; };
  const prior = bpm => Math.exp(-0.5 * Math.pow(Math.log2(bpm / 100) / 1.4, 2));
  const score = l => acAt(l) + 0 * acAt(l / 2) + 0.5 * acAt(2 * l) + 0.25 * acAt(3 * l) + 0.5 * acAt(4 * l);
  let best = -1, bestL = lagMin, sum = 0, cnt = 0;
  for (let L = lagMin; L <= lagMax; L++) { const s = score(L) * prior(60 * fps / L); sum += s; cnt++; if (s > best) { best = s; bestL = L; } }
  // parabolic refinement
  const y0 = score(bestL - 1), y1 = score(bestL), y2 = score(bestL + 1), den = y0 - 2 * y1 + y2;
  let lag = den < 0 ? bestL + 0.5 * (y0 - y2) / den : bestL;
  // octave decision (half/double-time is the classic ambiguity): compare T/2, T, 2T with a
  // hip-hop-leaning prior centred ~110 BPM. Still an estimate — the user can always correct it.
  const oprior = bpm => Math.exp(-0.5 * Math.pow(Math.log2(bpm / OCT_C) / OCT_S, 2));
  let ob = -1, ol = lag;
  for (const m of [0.5, 1, 2]) { const l = lag / m, b = 60 * fps / l; if (b < 55 || b > 200 || l < 2) continue; const v = score(l) * (m === 1 ? 1 : OCT_W) * oprior(b); if (v > ob) { ob = v; ol = l; } }
  lag = ol;
  let bpm = 60 * fps / lag; const conf = best / (sum / cnt + 1e-9);
  // loops: most loops are cut to whole 4/4 bars, so the file length itself gives strong tempo
  // candidates (240*bars/dur). Pick the one whose quarter-note grid (phase 0 = loop start) lines
  // up with the onsets, weighted by the octave prior. Falls back to autocorrelation otherwise.
  let snapped = false;
  if (loopish && dur > 1.2) {
    let mEnv = 0; for (let i = 0; i < N; i++) mEnv += env[i]; mEnv = mEnv / N + 1e-9;
    // the flux peak lands ~n/hop frames before the true onset (window look-ahead) — search a small offset range
    const fit = (c, div) => { const step = fps * 60 / c / div; let best = 0; for (let o = -10; o <= 3; o++) { let s = 0, k = 0; for (let t = 0; t < N - 1; t += step, k++) { const i = Math.round(t) + o; s += Math.max(env[i] || 0, env[i + 1] || 0, env[i - 1] || 0); } if (k && s / k > best) best = s / k; } return best / mEnv; };
    let bc = null, bs = -1;
    for (const bars of [0.5, 1, 2, 4, 8, 16, 32]) {
      const c = 240 * bars / dur; if (c < 55 || c > 200) continue;
      // only trust a length candidate that agrees with the autocorrelation family (×1, ×2, ½, 3:2, 4:3)
      const near = m => Math.abs(c - bpm * m) / (bpm * m) < 0.04;
      const oct = [1, 2, 0.5].some(near), odd = [1.5, 2 / 3, 4 / 3, 0.75].some(near);
      if (!oct && !odd) continue;
      const q = fit(c, 1), e = fit(c, 2), v = (0.6 * q + 0.4 * e) * oprior(c);
      if (q > 1.6 && v > bs) { bs = v; bc = c; }
    }
    if (bc) { bpm = bc; snapped = true; }
  }
  while (bpm < 65) bpm *= 2; while (bpm >= 185) bpm /= 2;
  bpm = Math.abs(bpm - Math.round(bpm)) < 0.25 ? Math.round(bpm) : Math.round(bpm * 10) / 10;
  return { bpm, conf: Math.min(1, (conf - 1) / 3), snapped };
}
function _tune(c, s, w, mb) { if (mb != null) MINOR_BIAS = mb; OCT_C = c; OCT_S = s; OCT_W = w; 
}

/* ---------- key (estimate) ---------- */
function estimateKey(x, sr) {
  const n = 4096, hop = 2048, frames = stft(x, n, hop, 400), chroma = new Float64Array(12);
  const kLo = Math.ceil(80 * n / sr), kHi = Math.min(n / 2 - 2, Math.floor(2100 * n / sr));
  const pcOf = new Int8Array(n / 2).fill(-1); for (let k = kLo; k <= kHi; k++) { const f = k * sr / n, midi = 69 + 12 * Math.log2(f / 440); pcOf[k] = ((Math.round(midi) % 12) + 12) % 12; }
  // loops usually open on the tonic chord: weight the first quarter of the clip (and the bass) a bit more.
  // This helps relative major/minor (e.g. Am vs C), which share the same notes — still an estimate.
  const F = frames.length, kBass = Math.floor(260 * n / sr);
  frames.forEach((m, fi) => {
    let mx = 0; for (let k = kLo; k <= kHi; k++) mx = Math.max(mx, m[k]); if (mx <= 1e-6) return;
    const w = fi < F / 4 ? 2 : 1;
    for (let k = kLo; k <= kHi; k++) if (m[k] > m[k - 1] && m[k] >= m[k + 1] && m[k] > 0.05 * mx) chroma[pcOf[k]] += w * Math.sqrt(m[k] / mx) * (k <= kBass ? 1.5 : 1);
  });
  const tot = chroma.reduce((a, b) => a + b, 0);
  if (tot <= 0) return { key: null, root: null, mode: null, conf: 0, chroma: Array.from(chroma), peaky: 0 };
  const cn = Array.from(chroma, v => v / tot);
  const res = [];
  for (let r = 0; r < 12; r++) {
    const rot = cn.slice(r).concat(cn.slice(0, r));
    res.push({ root: r, mode: 'major', c: pearson(rot, KS_MAJ) }); res.push({ root: r, mode: 'minor', c: pearson(rot, KS_MIN) });
  }
  // hip-hop leans minor: if the winner is major and its relative minor is almost as likely, call it minor
  res.forEach(r => { if (r.mode === 'minor') r.c += MINOR_BIAS; });
  res.sort((a, b) => b.c - a.c);
  const best = res[0], mean = cn.reduce((a, b) => a + b, 0) / 12, peaky = Math.max(...cn) / mean;
  return { key: KEYS[best.root] + (best.mode === 'minor' ? 'm' : ''), root: best.root, mode: best.mode, conf: Math.max(0, Math.min(1, (best.c - res[1].c) * 4 + best.c * 0.5)), corr: best.c, chroma: cn, peaky };
}

/* ---------- timbre features ---------- */
function timbre(frames, sr, n) {
  let flat = 0, cent = 0, c = 0; const binHz = sr / n;
  for (const m of frames) {
    let s = 0, ls = 0, cs = 0, k0 = 1; for (let k = k0; k < m.length; k++) { const v = m[k] + 1e-9; s += v; ls += Math.log(v); cs += v * k * binHz; }
    const N = m.length - k0, am = s / N; if (am < 1e-6) continue; flat += Math.exp(ls / N) / am; cent += cs / s; c++;
  }
  return { flatness: c ? flat / c : 1, centroid: c ? cent / c : 0 };
}
function zcrStats(x, sr) {
  const W = Math.round(0.025 * sr), z = []; for (let s = 0; s + W <= x.length; s += W) { let n = 0, e = 0; for (let i = s + 1; i < s + W; i++) { if ((x[i] >= 0) !== (x[i - 1] >= 0)) n++; e += x[i] * x[i]; } if (e / W > 1e-6) z.push(n / W); }
  const m = z.reduce((a, b) => a + b, 0) / Math.max(1, z.length), sd = Math.sqrt(z.reduce((a, b) => a + (b - m) * (b - m), 0) / Math.max(1, z.length));
  return { zcr: m, zcrVar: m ? sd / m : 0 };
}
/** f0 (YIN-lite) of a short tonal segment; returns Hz or null */
function estimateF0(x, sr) {
  const start = Math.min(x.length - 1, Math.round(0.03 * sr)), N = Math.min(x.length - start, Math.round(0.25 * sr)); if (N < 512) return null;
  const seg = x.subarray(start, start + N), tauMin = Math.floor(sr / 1000), tauMax = Math.min(Math.floor(sr / 30), Math.floor(N / 2));
  const d = new Float32Array(tauMax + 1); for (let t = 1; t <= tauMax; t++) { let s = 0; for (let i = 0; i + t < N - tauMax / 2 && i < N - t; i++) { const v = seg[i] - seg[i + t]; s += v * v; } d[t] = s; }
  const cm = new Float32Array(tauMax + 1); let run = 0; cm[0] = 1; for (let t = 1; t <= tauMax; t++) { run += d[t]; cm[t] = d[t] * t / (run || 1); }
  for (let t = tauMin; t < tauMax; t++) if (cm[t] < 0.15 && cm[t] <= cm[t + 1]) { const a = cm[t - 1], b = cm[t], c = cm[t + 1], den = a - 2 * b + c, tt = den > 0 ? t + 0.5 * (a - c) / den : t; return sr / tt; }
  let bt = tauMin; for (let t = tauMin; t <= tauMax; t++) if (cm[t] < cm[bt]) bt = t; return cm[bt] < 0.35 ? sr / bt : null;
}
/** seconds until the level stays 30 dB under its peak (short = hat/tick, longer = snare/clap) */
function decayT(x, sr) { let pk = 0, pi = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > pk) { pk = a; pi = i; } } const th = pk * 0.0316, W = Math.round(0.005 * sr); let last = pi; for (let s = pi; s + W <= x.length; s += W) { let m = 0; for (let i = s; i < s + W; i++) m = Math.max(m, Math.abs(x[i])); if (m > th) last = s + W; } return (last - pi) / sr; }
const NAME_HINTS = [
  [/808|sub\b/i, 'one-shot', '808'], [/kick|\bkik|\bbd\b/i, 'one-shot', 'kick'], [/snare|\bsnr|\bsd\b|rim/i, 'one-shot', 'snare'], [/clap/i, 'one-shot', 'clap'],
  [/hi.?hat|hat\b|hats|\bhh|\boh\b|cymbal|shaker/i, 'one-shot', 'hat'], [/perc|tom|conga|bongo/i, 'one-shot', 'perc'],
  [/vox|vocal|acapella|accapella|adlib|chant|voice|hook/i, 'vocal', ''], [/\bfx\b|riser|sweep|impact|whoosh|noise|transition|downlifter|uplifter/i, 'fx', ''],
  [/drum|break|groove|beat|loop.*(drum|perc)/i, 'drum loop', ''], [/melod|keys|piano|guitar|synth|pad|chord|string|bell|lead|flute|horn|sample|loop/i, 'melody', ''],
];
/** Full analysis of a decoded sample. chs: array of Float32Array channels, sr: sample rate */
function analyze(chs, sr, name) {
  const mono = mixMono(chs), dur = mono.length / sr;
  let peak = 0, ss = 0; for (const v of mono) { const a = Math.abs(v); if (a > peak) peak = a; ss += v * v; }
  const rmsDb = 20 * Math.log10(Math.sqrt(ss / Math.max(1, mono.length)) + 1e-9);
  const AS = 11025, x = resample(mono.subarray(0, Math.min(mono.length, Math.round(45 * sr))), sr, AS);
  const { env, fps, frames } = onsetEnvelope(x, AS);
  const onsets = pickOnsets(env, fps, 512);
  const tim = timbre(frames.filter((_, i) => i % 2 === 0), AS, 1024), zc = zcrStats(x, AS);
  const key = estimateKey(x, AS);
  // centroid of the attack at full bandwidth (one-shot typing)
  const att = resample(mono.subarray(0, Math.min(mono.length, Math.round(0.25 * sr))), sr, 44100);
  const attT = timbre(stft(att.length >= 2048 ? att : Float32Array.from({ length: 2048 }, (_, i) => att[i] || 0), 2048, 512, 12), 44100, 2048);
  const density = onsets.length / Math.max(0.5, dur);
  // percussive vs tonal (heuristic): noisy spectrum + weak pitch-class focus → percussive
  const tonalScore = (key.peaky || 0) * 0.55 + (1 - Math.min(1, tim.flatness * 3)) * 1.2 - Math.min(1, density / 6) * 0.4;
  const percussive = tonalScore < 1.35;
  let tag, sub = '';
  if (dur < 1.6) tag = 'one-shot';
  else if (percussive) tag = tim.flatness > 0.35 && density < 1.2 ? 'fx' : 'drum loop';
  else tag = zc.zcrVar > 0.9 && density < 4 ? 'vocal' : 'melody';
  let f0 = null;
  if (tag === 'one-shot') {
    f0 = !percussive || attT.centroid < 400 ? estimateF0(mono, sr) : null;
    if (f0 && f0 < 160 && dur > 0.25) sub = '808';
    else if (attT.centroid < 700) sub = 'kick';
    else if (attT.centroid > 6500 && decayT(mono, sr) < 0.09) sub = 'hat';
    else if (attT.centroid > 6500 && tim.flatness > 0.25) sub = 'snare';
    else if (attT.centroid > 6500) sub = 'hat';
    else if (!percussive && f0) sub = 'note';
    else sub = tim.flatness > 0.25 ? 'snare' : 'perc';
  }
  let hinted = false;
  for (const [re, t, s] of NAME_HINTS) if (re.test(name || '')) { if (t === 'one-shot' && dur > 3) continue; tag = t; if (s) sub = s; hinted = true; break; }
  if (sub === '808' && !f0) f0 = estimateF0(mono, sr);
  const loopish = tag === 'drum loop' || tag === 'melody' || tag === 'vocal' || (dur > 1.6 && onsets.length > 3);
  const tempo = dur >= 1.6 && onsets.length >= 3 ? estimateTempo(env, fps, dur, loopish) : { bpm: null, conf: 0 };
  return {
    dur, sr, ch: chs.length, peakDb: 20 * Math.log10(peak + 1e-9), rmsDb,
    bpm: tempo.bpm, bpmConf: tempo.conf, bpmSnapped: !!tempo.snapped,
    // one-shots: report the pitched note from f0 (e.g. an 808 in F#) instead of a scale key
    ...(tag === 'one-shot'
      ? (f0 ? (pc => ({ key: KEYS[pc], keyRoot: pc, keyMode: 'note', keyConf: 0.6, note: KEYS[pc] + (Math.floor((69 + 12 * Math.log2(f0 / 440)) / 12) - 1) }))(((Math.round(69 + 12 * Math.log2(f0 / 440)) % 12) + 12) % 12)
        : { key: null, keyRoot: null, keyMode: null, keyConf: 0, note: null })
      : { key: key.key, keyRoot: key.root, keyMode: key.mode, keyConf: key.conf, note: null }),
    percussive, tonalScore, flatness: tim.flatness, centroid: attT.centroid, zcr: zc.zcr, zcrVar: zc.zcrVar, density,
    onsets, tag, sub, f0, nameHint: hinted, bars: tempo.bpm ? Math.max(1, Math.round(dur * tempo.bpm / 240)) : null,
  };
}
function peaks(chs, cols) { const n = chs[0].length, out = new Float32Array(cols), step = n / cols; for (let i = 0; i < cols; i++) { let m = 0; const a = Math.floor(i * step), b = Math.min(n, Math.floor((i + 1) * step)); for (const d of chs) for (let j = a; j < b; j += 2) { const v = Math.abs(d[j]); if (v > m) m = v; } out[i] = m; } let mx = 0; for (const v of out) mx = Math.max(mx, v); if (mx) for (let i = 0; i < cols; i++) out[i] /= mx; return Array.from(out, v => Math.round(v * 1000) / 1000); }

/* ---------- time-stretch (WSOLA) and pitch shift ---------- */
/** WSOLA time-stretch of channels to exactly outLen samples. Artifact-tolerant, keeps pitch. */
function wsola(chs, outLen) {
  const inLen = chs[0].length, N = 2048, Hs = N / 2, tol = 512, w = hann(N), ratio = outLen / inLen, Ha = Hs / ratio;
  const mono = mixMono(chs), out = chs.map(() => new Float32Array(outLen + N)), norm = new Float32Array(outLen + N);
  let prevPos = 0;
  for (let k = 0; k * Hs < outLen; k++) {
    const nominal = Math.round(k * Ha); let pos = nominal;
    if (k > 0) {
      const target = prevPos + Hs; let best = -Infinity;
      for (let d = -tol; d <= tol; d += 4) {
        const p = nominal + d; if (p < 0 || p + N > inLen) continue; let s = 0;
        for (let i = 0; i < Hs; i += 4) s += (mono[p + i] || 0) * (mono[target + i] || 0);
        if (s > best) { best = s; pos = p; }
      }
    }
    pos = Math.max(0, Math.min(Math.max(0, inLen - N), pos));
    const o = k * Hs;
    for (let c = 0; c < chs.length; c++) { const src = chs[c], dst = out[c]; for (let i = 0; i < N; i++) dst[o + i] += (src[pos + i] || 0) * w[i]; }
    for (let i = 0; i < N; i++) norm[o + i] += w[i];
    prevPos = pos;
  }
  return out.map(d => { const r = new Float32Array(outLen); for (let i = 0; i < outLen; i++) r[i] = d[i] / Math.max(0.5, norm[i]); return r; });
}
/** pitch shift by semitones + stretch to outLen: resample (changes pitch & length) then WSOLA to the exact length */
function pitchStretch(chs, semis, outLen) { const rate = Math.pow(2, semis / 12); const rs = Math.abs(semis) > 0.01 ? chs.map(c => resampleRate(c, rate)) : chs; return wsola(rs, outLen); }
/** beat-slice stretch for drums: move each onset-to-onset slice to its new time (no pitch change, transients intact) */
function sliceStretch(chs, sr, onsetsSec, factor, outLen) {
  const out = chs.map(() => new Float32Array(outLen)), n = chs[0].length;
  const on = [0, ...onsetsSec.map(t => Math.max(0, Math.round(t * sr - 0.004 * sr)))].filter((v, i, a) => i === 0 || v - a[i - 1] > 0.02 * sr);
  const fade = Math.round(0.006 * sr);
  for (let i = 0; i < on.length; i++) {
    const a = on[i], b = i + 1 < on.length ? on[i + 1] : n, dst = Math.round(a * factor), nextDst = Math.round(b * factor);
    // slowing down leaves a short gap after each hit; speeding up cuts each slice where the next one starts
    const len = Math.min(b - a, outLen - dst, factor < 1 ? nextDst - dst + fade : b - a); if (len <= 0) continue;
    const srcLen = Math.min(len, n - a);
    for (let c = 0; c < chs.length; c++) { const s = chs[c], d = out[c]; for (let j = 0; j < srcLen; j++) { const g = j > srcLen - fade ? (srcLen - j) / fade : 1; d[dst + j] += s[a + j] * g; } }
  }
  return out;
}
/** semitone shift (−6…+5) that moves srcKey to targetKey, using the relative-minor equivalent for mode changes */
function keyShift(srcRoot, srcMode, dstRoot, dstMode) {
  if (srcRoot == null || dstRoot == null) return 0;
  const a = srcMode === 'major' ? (srcRoot + 9) % 12 : srcRoot, b = dstMode === 'major' ? (dstRoot + 9) % 12 : dstRoot;
  let s = ((b - a) % 12 + 12) % 12; if (s > 5) s -= 12; return s;
}
function parseKey(str) { const m = /^\s*([A-Ga-g])([#b♯♭]?)\s*(m|min|minor|maj|major)?\s*$/.exec(str || ''); if (!m) return null; const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1].toUpperCase()]; const acc = m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0; const root = (base + acc + 12) % 12, mode = m[3] && /^m(in)?/.test(m[3]) && !/maj/.test(m[3]) ? 'minor' : 'major'; return { root, mode, key: KEYS[root] + (mode === 'minor' ? 'm' : '') }; }

G.VaultDSP = { KEYS, fft, stft, resample, resampleRate, mixMono, onsetEnvelope, pickOnsets, estimateTempo, estimateKey, estimateF0, analyze, peaks, wsola, pitchStretch, sliceStretch, keyShift, parseKey, median, _tune };
})(typeof window !== 'undefined' ? window : globalThis);
