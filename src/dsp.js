// Small signal-processing helpers. Plain arrays in, plain arrays out, no Web Audio, so everything also runs in Node.

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Real FFT helper: returns a function that writes |X|² of a windowed frame into `out` (length n/2). */
export function powerSpectrum(n) {
  const cos = new Float32Array(n / 2), sin = new Float32Array(n / 2), rev = new Uint32Array(n), win = new Float32Array(n);
  const bits = Math.log2(n);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
    win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  }
  const re = new Float32Array(n), im = new Float32Array(n);
  return (x, start, out) => {
    for (let i = 0; i < n; i++) { const s = x[start + i]; re[rev[i]] = (s === undefined ? 0 : s) * win[i]; im[i] = 0; }
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2, step = n / size;
      for (let i = 0; i < n; i += size)
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half;
          const tr = re[b] * cos[k] + im[b] * sin[k], ti = im[b] * cos[k] - re[b] * sin[k];
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
    }
    for (let i = 0; i < n / 2; i++) out[i] = re[i] * re[i] + im[i] * im[i];
    return out;
  };
}

/** Second-order low-pass (Butterworth). Call twice in a row for a 24 dB/octave slope. */
export function lowpass(freq, sr, q = Math.SQRT1_2) {
  const w = (2 * Math.PI * Math.min(freq, sr * 0.45)) / sr, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al;
  const b0 = (1 - c) / 2 / a0, b1 = (1 - c) / a0, a1 = (-2 * c) / a0, a2 = (1 - al) / a0;
  let z1 = 0, z2 = 0;
  return (x) => { const y = b0 * x + z1; z1 = b1 * x - a1 * y + z2; z2 = b0 * x - a2 * y; return y; };
}

const W = 2048, H = W / 2, TOL = 512, KEEP = 256; // WSOLA: window, hop, search range, drift allowed before a new splice
const HANN = Float32Array.from({ length: W }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / W));

/**
 * Plans how to read a song along a time map without changing its pitch (WSOLA).
 * `map(t)` gives the source position in seconds for output second t. As long as the map runs at normal speed the
 * samples are copied one to one; only where it drifts by more than ~6 ms does a new, well-matching splice happen.
 * Jumps in the map (loops) become a 23 ms crossfade. Returns the source sample of every window, so any piece of the
 * output can be read later and always sounds the same.
 */
export function splices(L, R, map, samples, sr) {
  const n = L.length, count = Math.ceil(samples / H) + 2, pos = new Int32Array(count);
  const mono = (i) => (i >= 0 && i < n ? L[i] + R[i] : 0);
  for (let f = 0; f < count; f++) {
    const ideal = Math.round(map(Math.max(0, f * H) / sr) * sr) - H; // window f is centred on output sample f * H
    if (!f) { pos[0] = ideal; continue; }
    const natural = pos[f - 1] + H;
    if (Math.abs(natural - ideal) <= KEEP) { pos[f] = natural; continue; }
    const score = (p, step) => {
      let c = 0, e = 1e-9;
      for (let i = 0; i < H; i += step) { const a = mono(natural + i), b = mono(p + i); c += a * b; e += b * b; }
      return c / Math.sqrt(e);
    };
    let best = -Infinity, at = ideal;
    for (let d = -TOL; d <= TOL; d += 4) { const s = score(ideal + d, 4); if (s > best) { best = s; at = ideal + d; } }
    const mid = at;
    best = -Infinity;
    for (let d = -3; d <= 3; d++) { const s = score(mid + d, 2); if (s > best) { best = s; at = mid + d; } }
    pos[f] = at;
  }
  return pos;
}

/** Output samples a..b of a song read along its splices. */
export function read(L, R, pos, a, b) {
  const N = Math.max(0, b - a), n = L.length, outL = new Float32Array(N), outR = new Float32Array(N);
  for (let f = Math.max(0, Math.floor(a / H)); f < pos.length && (f - 1) * H < b; f++) {
    const o = (f - 1) * H - a;
    for (let i = Math.max(0, -o); i < W && o + i < N; i++) {
      const p = pos[f] + i;
      if (p < 0 || p >= n) continue;
      outL[o + i] += L[p] * HANN[i];
      outR[o + i] += R[p] * HANN[i];
    }
  }
  return [outL, outR];
}

/** 16-bit PCM with a WAV header. `parts` is a list of Int16Array (interleaved stereo). */
export function wavHeader(bytes, sr) {
  const b = new ArrayBuffer(44), v = new DataView(b);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + bytes, true); str(8, "WAVEfmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 4, true);
  v.setUint16(32, 4, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, bytes, true);
  return b;
}
