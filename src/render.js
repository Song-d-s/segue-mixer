// Turns a plan into sound. Each song becomes one "voice": read along a time map (loops, tempo), split into three
// bands inside the transitions, given its own gain curves and effects, then added to the mix.
import { clamp, lowpass, read, splices } from "./dsp.js";
import { glideOf, posInA } from "./plan.js";

export const SR = 44100;
const ramp = (u, a, b) => { const v = clamp((u - a) / (b - a || 1e-6), 0, 1); return Math.sin((v * Math.PI) / 2); }; // equal power
const up = (u, a, b) => ramp(u, a, b), down = (u, a, b) => ramp(1 - u, 1 - b, 1 - a);

/** Gain per band [low, mid, high] at position u (0..1) of the transition, for the old and the new song. */
export const CURVES = {
  swap: { A: (u) => [down(u, 0.47, 0.52), down(u, 0.35, 1), down(u, 0.3, 0.95)], B: (u) => [up(u, 0.48, 0.53), up(u, 0, 0.6), up(u, 0, 0.5)] },
  late: { A: (u) => [down(u, 0.86, 0.9), down(u, 0.45, 0.95), down(u, 0.55, 1)], B: (u) => [up(u, 0.87, 0.91), up(u, 0, 0.55), up(u, 0, 0.4)] },
  split: { A: (u) => [down(u, 0.3, 0.35), down(u, 0.52, 0.68), down(u, 0.7, 0.95)], B: (u) => [up(u, 0.31, 0.36), up(u, 0.55, 0.72), up(u, 0, 0.35)] },
  filter: { A: (u) => [down(u, 0.2, 0.5), down(u, 0.45, 0.9), down(u, 0.7, 1)], B: (u) => [up(u, 0.42, 0.5), up(u, 0.15, 0.65), up(u, 0.05, 0.5)] },
  drop: { A: (u) => [down(u, 0.45, 0.8), 1, 1].map((g, i) => (u > 0.985 ? 0 : i ? g * (1 - 0.25 * u) : g)), B: (u) => [u >= 0.998 ? 1 : 0, up(u, 0.1, 0.9) * 0.75 + (u >= 0.998 ? 0.25 : 0), up(u, 0, 0.8) * 0.8 + (u >= 0.998 ? 0.2 : 0)] },
  echo: { A: (u) => Array(3).fill(u < 0.5 ? 1 : 0), B: (u) => Array(3).fill(u >= 0.5 ? 1 : 0) },
  wash: { A: (u) => [down(u, 0, 0.35), down(u, 0.1, 0.6), down(u, 0.1, 0.6)], B: (u) => [up(u, 0.35, 0.8), up(u, 0.3, 0.9), up(u, 0.3, 0.9)] },
  fade: { A: (u) => Array(3).fill(down(u, 0, 1)), B: (u) => Array(3).fill(up(u, 0, 1)) },
};

/** Where every song sits in the finished mix. Songs without a possible transition simply follow each other. */
export function layout(songs, plans) {
  const v = [];
  let start = 0, inn = null;
  songs.forEach((A, i) => {
    const out = plans[i] || null, src0 = inn ? inn.sB : 0, D = inn ? inn.D : 0, glide = inn ? glideOf(inn, A) : 0, sp = inn ? inn.sp : 1;
    // map: seconds since this voice started → position in the song
    const free = (t) => {
      if (t <= D) return src0 + t * sp;
      const x = Math.min(t - D, glide);
      return src0 + D * sp + x * sp + (glide ? ((1 - sp) * x * x) / (2 * glide) : 0) + Math.max(0, t - D - glide);
    };
    const endFree = src0 + D * sp + (glide * (1 + sp)) / 2;
    const timeOf = (pos) => D + glide + (pos - endFree); // inverse, valid after the glide
    const outAt = out ? timeOf(out.sA) : timeOf(A.dur), len = out ? outAt + out.D : outAt;
    const map = out ? (t) => (t < outAt ? free(t) : posInA(out, t - outAt)) : free;
    v.push({ i, start, len, map, inn, out, outAt, tail: out && ["echo", "wash"].includes(out.style) ? 4 : 0, beat: 60 / A.bpm, gain: A.gain });
    start += out ? outAt : len; inn = out;
  });
  return { voices: v, total: Math.max(...v.map((x) => x.start + x.len)) };
}

/** Renders samples a..b of one voice (counted from its start). */
function renderVoice(v, pcm, sa, sb) {
  const len = Math.round(v.len * SR), a = sa / SR, n = sb - sa, oL = new Float32Array(n), oR = new Float32Array(n);
  v.pos ||= splices(pcm.L, pcm.R, v.map, len, SR);
  const [L, R] = read(pcm.L, pcm.R, v.pos, sa, Math.max(sa, Math.min(sb, len)));
  oL.set(L); oR.set(R);
  const zone = (t0, D, curve) => {
    const s = Math.max(0, Math.round((t0 - a) * SR)), e = Math.min(L.length, Math.round((t0 + D - a) * SR));
    if (e <= s) return;
    for (const x of [oL, oR]) {
      // Split by subtraction: with equal gains the bands add up to exactly the original
      const l1 = lowpass(180, SR), l2 = lowpass(180, SR), m1 = lowpass(2600, SR), m2 = lowpass(2600, SR);
      let g = curve(0), g2 = g;
      for (let i = s; i < e; i++) {
        const k = (i - s) % 64;
        if (k === 0) { const u = (i / SR + a - t0) / D; g = curve(clamp(u, 0, 1)); g2 = curve(clamp(u + 64 / SR / D, 0, 1)); }
        const f = k / 64, low = l2(l1(x[i])), rest = x[i] - low, mid = m2(m1(rest)), high = rest - mid;
        x[i] = low * (g[0] + (g2[0] - g[0]) * f) + mid * (g[1] + (g2[1] - g[1]) * f) + high * (g[2] + (g2[2] - g[2]) * f);
      }
    }
  };
  if (v.inn) zone(0, v.inn.D, CURVES[v.inn.style].B);
  if (v.out) {
    zone(v.outAt, v.out.D, CURVES[v.out.style].A);
    if (v.out.style === "echo") echo(oL, oR, v.outAt + v.out.D / 2 - a, v.beat * 0.75);
    if (v.out.style === "wash") wash(oL, oR, v.outAt - a, v.out.D);
    if (v.out.style === "drop") riser(oL, oR, v.outAt - a, v.out.D);
  }
  for (let i = 0; i < n; i++) { oL[i] *= v.gain; oR[i] *= v.gain; }
  const edge = Math.round(0.006 * SR);
  if (sa <= 0) for (let i = 0; i < edge && i < n; i++) { oL[i] *= i / edge; oR[i] *= i / edge; }
  return [oL, oR];
}

/** The last beat before the cut repeats and dies away, bouncing between the speakers. */
function echo(L, R, cut, delay) {
  const d = Math.round(delay * SR), from = Math.round(cut * SR) - d, sl = lowpass(3200, SR), sr = lowpass(3200, SR);
  if (from < 0) return;
  for (let i = from + d, k = 0; i < L.length && k < SR * 5; i++, k++) {
    const fade = k > SR * 4 ? 1 - (k - SR * 4) / SR : 1;
    const a = L[i - d], b = R[i - d];
    L[i] += sl(b) * 0.62 * fade; R[i] += sr(a) * 0.62 * fade;
  }
}
/** A soft room swallows the old song (Schroeder reverb). */
function wash(L, R, t0, D) {
  const s = Math.max(0, Math.round(t0 * SR));
  [L, R].forEach((x, ch) => {
    const comb = [1557, 1617, 1491, 1422, 1277, 1356].map((d) => ({ b: new Float32Array(d + ch * 23), i: 0, z: 0 }));
    const ap = [225, 556, 441].map((d) => ({ b: new Float32Array(d + ch * 23), i: 0 }));
    for (let i = s; i < x.length; i++) {
      const send = clamp((i / SR - t0) / (D * 0.4), 0, 1), inp = x[i] * send;
      let y = 0;
      for (const c of comb) { const o = c.b[c.i]; c.z = o * 0.75 + c.z * 0.25; c.b[c.i] = inp + c.z * 0.9; c.i = (c.i + 1) % c.b.length; y += o; }
      y /= 6;
      for (const c of ap) { const o = c.b[c.i], z = y + o * 0.5; c.b[c.i] = z; y = o - z * 0.5; c.i = (c.i + 1) % c.b.length; }
      const left = (x.length - i) / SR;
      x[i] += y * 1.1 * Math.min(1, left / 1.5);
    }
  });
}
/** Rising noise into the drop, gone on the first beat. */
function riser(L, R, t0, D) {
  const s = Math.round((t0 + D * 0.5) * SR), e = Math.round((t0 + D) * SR);
  let seed = 1, zl = 0, zr = 0;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 1073741823.5) - 1;
  for (let i = Math.max(0, s); i < e && i < L.length; i++) {
    const u = (i - s) / (e - s), k = 0.04 + 0.5 * u * u, a = rnd(), b = rnd();
    zl += k * (a - zl); zr += k * (b - zr);
    const g = 0.1 * u * u * Math.min(1, (e - i) / 400);
    L[i] += (a - zl) * g; R[i] += (b - zr) * g;
  }
}

const soft = (x) => { const a = Math.abs(x); return a < 0.85 ? x : Math.sign(x) * (0.85 + 0.14 * Math.tanh((a - 0.85) / 0.14)); };

/** Renders seconds t0..t1 of the mix as interleaved 16-bit samples. getPcm(i) returns {L, R} of song i (may be async). */
export async function renderSpan(lay, getPcm, t0, t1) {
  const s0 = Math.round(t0 * SR), s1 = Math.round(t1 * SR), n = s1 - s0, L = new Float32Array(n), R = new Float32Array(n);
  for (const v of lay.voices) {
    const vs = Math.round(v.start * SR), a = Math.max(s0, vs), b = Math.min(s1, vs + Math.round((v.len + v.tail) * SR));
    if (b <= a) continue;
    // If the cut falls into a transition or its tail, start where that transition starts: filters and echoes need a past
    const rel = a - vs, out = v.out ? Math.round((v.outAt - 2) * SR) : Infinity;
    const from = v.inn && rel < v.inn.D * SR ? 0 : rel > out ? Math.max(0, out) : rel;
    const [x, y] = renderVoice(v, await getPcm(v.i), from, b - vs), o = a - s0 - (rel - from);
    for (let i = rel - from; i < x.length; i++) { L[o + i] += x[i]; R[o + i] += y[i]; }
  }
  const out = new Int16Array(n * 2);
  for (let i = 0; i < n; i++) { out[2 * i] = soft(L[i]) * 32767; out[2 * i + 1] = soft(R[i]) * 32767; }
  return out;
}

/** Cut points for rendering the whole mix piece by piece: each piece needs at most two songs. */
export function spans(lay) {
  const cuts = [0, ...lay.voices.filter((v) => v.inn).map((v) => v.start), lay.total];
  return cuts.slice(1).map((c, i) => [cuts[i], c]).filter(([a, b]) => b - a > 0.01);
}
