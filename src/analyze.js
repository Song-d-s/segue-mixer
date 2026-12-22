// Listens to one song and writes down what a DJ would want to know: tempo, beats, bars, key, energy, where somebody
// sings, where the chorus is and where the drops are. Everything is measured from the audio, nothing is looked up.
import { clamp, powerSpectrum } from "./dsp.js";

export const STEP = 0.1; // seconds per value in the energy/voice curves
export const at = (arr, t) => arr[clamp(Math.round(t / STEP), 0, arr.length - 1)];
export function meanOf(arr, t0, t1) {
  const a = Math.max(0, Math.floor(t0 / STEP)), b = Math.min(arr.length - 1, Math.ceil(t1 / STEP));
  let m = 0, c = 0;
  for (let i = a; i <= b; i++) { m += arr[i]; c++; }
  return c ? m / c : 0;
}

function normalize(a, q = 0.95) {
  const s = Float32Array.from(a).sort(), p = s[Math.floor(s.length * q)] || 1;
  return a.map((x) => Math.min(1, x / p));
}
function smooth(a, r) {
  const out = new Float32Array(a.length);
  let sum = 0, n = 0;
  for (let i = -r; i < a.length; i++) {
    if (i + r < a.length) { sum += a[i + r]; n++; }
    if (i - r - 1 >= 0) { sum -= a[i - r - 1]; n--; }
    if (i >= 0) out[i] = sum / n;
  }
  return out;
}

/** Tempo candidates from the rhythm curve: autocorrelation with support from multiples, gently preferring 90–150 BPM. */
function findPeriods(on, fps) {
  const n = on.length, mean = on.reduce((a, b) => a + b, 0) / n, x = on.map((v) => v - mean);
  const maxLag = Math.min(n - 1, Math.ceil((fps * 60 * 4) / 60)), ac = new Float32Array(maxLag + 2);
  for (let l = 1; l <= maxLag; l++) { let s = 0; for (let i = 0; i + l < n; i++) s += x[i] * x[i + l]; ac[l] = s / (n - l); }
  const get = (l) => { const i = Math.floor(l), f = l - i; return i + 1 <= maxLag ? ac[i] * (1 - f) + ac[i + 1] * f : 0; };
  const all = [];
  for (let bpm = 60; bpm <= 190; bpm += 0.25) {
    const p = (60 / bpm) * fps;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 118) / 0.7) ** 2);
    const s = (get(p) + 0.6 * get(2 * p) + 0.5 * get(4 * p) + 0.25 * get(3 * p) - 0.3 * get(1.5 * p)) * prior;
    all.push({ s, p });
  }
  return all.filter((c, i) => c.s > (all[i - 1]?.s ?? -Infinity) && c.s >= (all[i + 1]?.s ?? -Infinity)).sort((a, b) => b.s - a.s).slice(0, 9);
}

/** Straight grid at exactly one tempo: the rate and offset at which the whole rhythm curve lines up best. */
function findGrid(on, bass, fps, period) {
  const n = on.length, mean = on.reduce((a, b) => a + b, 0) / n || 1;
  const pulse = (f) => { // Fourier sum over the entire song, very sharp in tempo
    let sum = 0;
    for (const h of [1, 2, 4]) {
      const w = (2 * Math.PI * f * h) / fps, cw = Math.cos(w), sw = Math.sin(w);
      let c = 1, s = 0, re = 0, im = 0;
      for (let i = 0; i < n; i++) { re += on[i] * c; im += on[i] * s; const k = c * cw - s * sw; s = s * cw + c * sw; c = k; }
      sum += Math.hypot(re, im);
    }
    return sum;
  };
  const f0 = fps / period, res = fps / n / 8;
  let f = f0, best = -1;
  for (let x = f0 * 0.975; x <= f0 * 1.025; x += res) { const v = pulse(x); if (v > best) { best = v; f = x; } }
  for (let st = res / 2; st > res / 40; st /= 2) for (const x of [f - st, f + st]) { const v = pulse(x); if (v > best) { best = v; f = x; } }
  if (Math.abs(f * 60 - Math.round(f * 60)) < 0.04) f = Math.round(f * 60) / 60; // most productions use a whole number
  const per = 1 / f, O = Math.round(per / 0.004);
  const profile = (a, b, src = on) => { // average rhythm strength for every offset within one beat, between seconds a and b
    const v = new Float32Array(O);
    let c = 0;
    for (let k = Math.ceil(a / per); (k + 1) * per < b; k++, c++) for (let o = 0; o < O; o++) { const x = (k * per + (o * per) / O) * fps, i = Math.floor(x); if (i + 1 < n) v[o] += src[i] + (src[i + 1] - src[i]) * (x - i); }
    return v.map((x) => x / (c || 1));
  };
  const all = profile(0, n / fps), kick = profile(0, n / fps, bass), half = O >> 1;
  let o = all.indexOf(Math.max(...all));
  // Off-beat hi-hats can be louder than the beat itself: the bass drum decides which of the two it is
  const around = (v, c) => { let m = 0; for (let d = -8; d <= 8; d++) m = Math.max(m, v[(c + d + O) % O]); return m; };
  const alt = (o + half) % O;
  if (around(kick, alt) / (around(kick, o) + 1e-9) * Math.sqrt(around(all, alt) / all[o]) > 1) { let b = alt; for (let d = -8; d <= 8; d++) { const c = (alt + d + O) % O; if (all[c] > all[b]) b = c; } o = b; }
  // Does the grid still fit everywhere? Check it in pieces of 16 beats, ignoring quiet ones.
  const near = Math.max(2, Math.round((0.045 / per) * O)), len = 16 * per;
  let fit = 0, count = 0;
  for (let t = 0; t + len <= n / fps; t += len) {
    const q = profile(t, t + len + 1e-6), m = q.reduce((a, b) => a + b, 0) / O;
    if (m < mean * 0.35) continue;
    let here = 0, off = 0;
    for (let d = -near; d <= near; d++) { here = Math.max(here, q[(o + d + O) % O]); off = Math.max(off, q[(o + d + O + half) % O]); }
    count++;
    if (here > m * 1.2 && Math.max(here, off) >= 0.75 * Math.max(...q)) fit++;
    else if (here > m * 1.5 || off > m * 1.8) fit += 0.5;
  }
  return { per, off: (o * per) / O, steady: count ? fit / count : 0, peak: Math.max(all[o], all[alt]) / mean };
}

/** Beat tracking by dynamic programming (Ellis 2007), for songs whose tempo moves. */
function followBeats(on, fps, period) {
  const n = on.length, score = new Float32Array(n), from = new Int32Array(n).fill(-1);
  const sd = Math.sqrt(on.reduce((a, b) => a + b * b, 0) / n) || 1;
  const lo = Math.round(period * 0.7), hi = Math.round(period * 1.4), pen = new Float32Array(hi + 1);
  for (let l = lo; l <= hi; l++) pen[l] = 100 * Math.log(l / period) ** 2;
  for (let i = 0; i < n; i++) {
    let b = 0, bi = -1;
    for (let l = lo; l <= hi && i - l >= 0; l++) { const s = score[i - l] - pen[l]; if (s > b) { b = s; bi = i - l; } }
    score[i] = on[i] / sd + b; from[i] = bi;
  }
  let e = n - 1;
  for (let i = Math.max(0, n - hi); i < n; i++) if (score[i] > score[e]) e = i;
  const beats = [];
  for (let i = e; i >= 0; i = from[i]) beats.push(i / fps);
  return beats.reverse();
}

function findBeats(on, bass, fps) {
  const cands = findPeriods(on, fps), n = on.length;
  if (!cands.length) return { beats: [], steady: 0, bpm: 120 };
  const rate = (g) => g.steady * (0.5 + g.w) * Math.log(Math.max(1, g.peak)); // a wrong tempo never lines up, its peak stays near 1
  const grids = cands.map((c) => ({ ...findGrid(on, bass, fps, c.p), w: Math.max(0, c.s / cands[0].s) }));
  let g = grids.sort((a, b) => rate(b) - rate(a))[0];
  // 82 and 164 BPM are the same groove counted differently. Count everything between 75 and 150 so songs can meet.
  const fold = g.per < 60 / 150 ? 2 : g.per > 60 / 75 ? 0.5 : 0;
  if (fold) { const f = findGrid(on, bass, fps, g.per * fold * fps); if (f.steady >= 0.7) g = f; }
  if (g.steady >= 0.7 && g.peak > 2.2) {
    const beats = [];
    for (let k = Math.ceil((-0.05 - g.off) / g.per); g.off + k * g.per < n / fps; k++) beats.push(g.off + k * g.per);
    return { beats, steady: g.steady, bpm: 60 / g.per };
  }
  const beats = followBeats(on, fps, cands[0].p), dif = beats.slice(1).map((t, i) => t - beats[i]).sort((x, y) => x - y);
  return { beats, steady: Math.min(g.steady, 0.5), bpm: 60 / (dif[dif.length >> 1] || cands[0].p / fps) };
}

const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const NAMES = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
function findKey(chroma) {
  const corr = (p, r) => {
    const mc = chroma.reduce((a, b) => a + b, 0) / 12, mp = p.reduce((a, b) => a + b, 0) / 12;
    let s = 0, a = 0, b = 0;
    for (let i = 0; i < 12; i++) { const x = chroma[(i + r) % 12] - mc, y = p[i] - mp; s += x * y; a += x * x; b += y * y; }
    return s / Math.sqrt(a * b || 1);
  };
  let best = { s: -2 };
  for (let r = 0; r < 12; r++) for (const minor of [false, true]) { const s = corr(minor ? MIN : MAJ, r); if (s > best.s) best = { s, r, minor }; }
  // Camelot wheel: neighbours on the wheel sound good together
  const num = ((((best.minor ? best.r + 3 : best.r) * 7) % 12) + 7) % 12 + 1;
  return { num, letter: best.minor ? "A" : "B", label: num + (best.minor ? "A" : "B"), name: NAMES[best.r] + (best.minor ? " minor" : " major"), sure: best.s };
}

/** @param {{L:Float32Array,R:Float32Array,sr:number}} pcm */
export function analyze({ L, R, sr }) {
  // Half rate is plenty for all measurements; mid = what both speakers share, side = the difference
  const n = Math.floor(L.length / 2), sr2 = sr / 2, mid = new Float32Array(n), side = new Float32Array(n);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const a = L[2 * i] + L[2 * i + 1], b = R[2 * i] + R[2 * i + 1];
    mid[i] = (a + b) / 4; side[i] = (a - b) / 4;
    peak = Math.max(peak, Math.abs(L[2 * i]), Math.abs(R[2 * i]));
  }
  const dur = L.length / sr, FFT = 1024, HOP = 256, fps = sr2 / HOP, F = Math.max(1, Math.floor((n - FFT) / HOP));
  const spec = powerSpectrum(FFT), P = new Float32Array(FFT / 2), Q = new Float32Array(FFT / 2), prev = new Float32Array(FFT / 2);
  const hz = sr2 / FFT, bin = (f) => Math.round(f / hz);
  const bLow = bin(160), bVoc0 = bin(220), bVoc1 = bin(3400), bMid = bin(2500), bTop = Math.min(FFT / 2, bin(10000));
  const flux = new Float32Array(F), fluxLow = new Float32Array(F), low = new Float32Array(F), md = new Float32Array(F), high = new Float32Array(F);
  const centre = new Float32Array(F), tonal = new Float32Array(F), rms = new Float32Array(F);
  for (let f = 0; f < F; f++) {
    spec(mid, f * HOP, P); spec(side, f * HOP, Q);
    let fx = 0, fl = 0, l = 0, m = 0, h = 0, c = 0, lg = 0, cnt = 0, pk = 0;
    for (let k = 1; k < bTop; k++) {
      const e = P[k] + Q[k], v = Math.log1p(30 * Math.sqrt(P[k])), d = v - prev[k];
      prev[k] = v;
      if (d > 0) { fx += d; if (k < bLow) fl += d; }
      if (k < bLow) l += e; else if (k < bMid) m += e; else h += e;
      if (k >= bVoc0 && k < bVoc1) { const x = Math.max(0, P[k] - 2 * Q[k]); c += x; lg += Math.log(P[k] + 1e-9); cnt++; pk += P[k]; }
    }
    flux[f] = fx; fluxLow[f] = fl; low[f] = Math.sqrt(l); md[f] = Math.sqrt(m); high[f] = Math.sqrt(h);
    centre[f] = Math.sqrt(c);
    tonal[f] = clamp((Math.log(pk / cnt + 1e-9) - lg / cnt) / 5, 0, 1); // 0 = noise-like, 1 = clear harmonics
    rms[f] = l + m + h;
  }
  const loc = smooth(flux, Math.round(fps * 0.5)), on = flux.map((v, i) => Math.max(0, v - loc[i]));
  const bt = findBeats(on, fluxLow, fps);
  const shift = FFT / 2 / sr2; // frames are stamped at their start, sound is heard at their centre
  const beats = bt.beats.map((t) => (Math.abs(t + shift) < 0.03 ? 0 : t + shift)).filter((t) => t >= 0 && t < dur);

  // Chroma per beat: gives the key and helps to find the "one" (chords usually change there)
  const CF = 8192, cs = powerSpectrum(CF), C = new Float32Array(CF / 2), chroma = new Float32Array(12), perBeat = [];
  const pc = new Int8Array(CF / 2).fill(-1);
  for (let k = 1; k < CF / 2; k++) { const f = (k * sr2) / CF; if (f > 65 && f < 2100) pc[k] = ((Math.round(12 * Math.log2(f / 440)) + 9) % 12 + 12) % 12; }
  for (const t of beats) {
    cs(mid, Math.round(t * sr2), C);
    const v = new Float32Array(12);
    for (let k = 1; k < CF / 2; k++) if (pc[k] >= 0) v[pc[k]] += Math.sqrt(C[k]);
    const s = v.reduce((a, b) => a + b, 0) || 1;
    for (let i = 0; i < 12; i++) { v[i] /= s; chroma[i] += v[i]; }
    perBeat.push(v);
  }
  const phase = [0, 0, 0, 0], ls = Math.sqrt(fluxLow.reduce((a, b) => a + b * b, 0) / F) || 1;
  beats.forEach((t, i) => {
    const f = Math.round((t - shift) * fps);
    let l = 0;
    for (let d = -2; d <= 2; d++) l = Math.max(l, fluxLow[f + d] || 0);
    let ch = 0;
    if (i) for (let k = 0; k < 12; k++) ch += Math.abs(perBeat[i][k] - perBeat[i - 1][k]);
    phase[i % 4] += (0.4 * l) / ls + ch * 3;
  });
  const one = phase.indexOf(Math.max(...phase));
  const downbeats = beats.filter((_, i) => i % 4 === one);

  // Curves on a 0.1 s raster
  const N = Math.ceil(dur / STEP) + 1;
  const res = (x) => {
    const o = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = Math.floor(i * STEP * fps), b = Math.max(a + 1, Math.floor((i + 1) * STEP * fps));
      let s = 0, c = 0;
      for (let k = a; k < b && k < F; k++) { s += x[k]; c++; }
      o[i] = c ? s / c : 0;
    }
    return o;
  };
  const A = { dur, bpm: bt.bpm, steady: bt.steady, beats, downbeats, cam: findKey(chroma), N };
  A.low = normalize(res(low)); A.mid = normalize(res(md)); A.high = normalize(res(high));
  A.en = A.low.map((v, i) => (v + A.mid[i] + A.high[i]) / 3);
  A.enMean = A.en.reduce((a, b) => a + b, 0) / N || 0.3;
  // Voice: strong, harmonic sound in the middle of the stereo image that keeps moving. An estimate, not a stem.
  const cn = normalize(res(centre)), tn = res(tonal), slow = smooth(cn, 20);
  const move = smooth(cn.map((v, i) => Math.abs(v - slow[i])), 10);
  const total = res(rms.map(Math.sqrt)), share = res(centre).map((v, i) => v / (total[i] + 1e-6));
  A.voc = smooth(cn.map((v, i) => clamp(v * 1.2 * clamp((share[i] - 0.25) / 0.35, 0, 1) * clamp((tn[i] - 0.18) / 0.22, 0, 1) * clamp(move[i] / 0.1, 0.3, 1), 0, 1)), 3);

  // Loudness: average of the louder passages, target about −14 dBFS RMS without clipping
  const pow = res(rms.map((v) => v / (FFT * FFT * 0.1875))), loud = Float32Array.from(pow).sort().slice(Math.floor(N * 0.4));
  const lv = 10 * Math.log10(loud.reduce((a, b) => a + b, 0) / loud.length + 1e-9);
  A.loud = lv;
  A.gain = Math.min(10 ** (clamp(-14 - lv, -14, 6) / 20), 0.98 / (peak || 1));
  structure(A);
  return A;
}

/** Phrases, chorus candidates, drops and useful places to leave or enter the song. */
export function structure(A) {
  const db = A.downbeats, bar = (A.barLen = 240 / A.bpm);
  A.ok = db.length >= 12;
  if (!A.ok) return A;
  A.phrase = db.map((t, i) => {
    const before = meanOf(A.en, t - 4 * bar, t), after = meanOf(A.en, t, t + 4 * bar);
    return Math.min(1, (Math.abs(after - before) / A.enMean) * 1.5);
  });
  // Bars usually come in groups of eight: find the offset where most changes happen
  const off = [...Array(8).keys()].map((o) => A.phrase.reduce((s, v, i) => s + (i % 8 === o ? v : 0), 0));
  A.phase = off.indexOf(Math.max(...off));
  A.phrase = A.phrase.map((nov, i) => {
    const k = (i - A.phase + 64) % 8;
    return Math.min(1, (k === 0 ? 1 : k === 4 ? 0.55 : k % 2 === 0 ? 0.2 : 0) * 0.6 + nov * 0.7);
  });
  const good = (i) => (i - A.phase + 64) % 4 === 0 || A.phrase[i] > 0.55;

  A.dropIdx = [];
  db.forEach((t, i) => {
    if (t < 6 || t > A.dur * 0.55 || !good(i)) return;
    const bE = meanOf(A.en, t - 2 * bar, t - 0.15), aE = meanOf(A.en, t + 0.1, t + 2 * bar), bL = meanOf(A.low, t - 2 * bar, t - 0.15), aL = meanOf(A.low, t + 0.1, t + 2 * bar);
    if (!(aE > A.enMean * 1.05 && aE > bE * 1.3 && aL > bL * 1.4 + 0.05)) return;
    const p = A.dropIdx[A.dropIdx.length - 1];
    if (p != null && i - p < 4) return;
    A.dropIdx.push(i);
  });

  // Chorus: eight-bar pieces that come back later in the song and sound full
  const H = 8, cand = db.map((_, i) => i).filter((i) => i + H < db.length && good(i));
  const vecs = cand.map((i) => {
    const v = [];
    for (let k = 0; k < H * 4; k++) { const x = db[i] + (k * bar) / 4; for (const c of [A.low, A.mid, A.high, A.voc]) v.push(meanOf(c, x, x + bar / 4)); }
    const m = v.reduce((a, b) => a + b, 0) / v.length, c = v.map((x) => x - m), nrm = Math.hypot(...c) || 1;
    return c.map((x) => x / nrm);
  });
  A.hook = new Float32Array(db.length);
  cand.forEach((i, a) => {
    let best = 0;
    cand.forEach((j, b) => { if (Math.abs(i - j) >= 14) best = Math.max(best, vecs[a].reduce((s, x, k) => s + x * vecs[b][k], 0)); });
    const en = meanOf(A.en, db[i], db[i] + H * bar) / A.enMean;
    A.hook[i] = clamp((best - 0.55) / 0.35, 0, 1) * clamp((en - 0.8) / 0.4, 0, 1);
  });
  A.hookIdx = cand.filter((i) => A.hook[i] > 0.4 && db[i] >= A.dur * 0.35 && db[i] + H * bar <= A.dur - 4).sort((x, y) => A.hook[y] - A.hook[x]).slice(0, 8);
  A.outIdx = db.map((_, i) => i).filter((i) => db[i] >= Math.max(A.dur * 0.45, A.dur - 150) && db[i] <= A.dur - 3 && good(i));
  A.inIdx = db.map((_, i) => i).filter((i) => db[i] <= Math.min(A.dur * 0.4, 70) && (i === 0 || good(i)));
  A.ok = A.outIdx.length > 0 && A.inIdx.length > 0;
  return A;
}
