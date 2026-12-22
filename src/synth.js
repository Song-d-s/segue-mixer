// Makes small, fully synthetic songs. Used by the tests and by the "demo songs" button, so nobody needs to supply
// (or this repo to ship) anybody's music.
const SR = 44100;
const note = (n) => 440 * 2 ** ((n - 69) / 12);

/** opt: bpm, root (MIDI note), minor, bars, seed, lead (0/1). Sections: intro, verse, build, chorus, verse, chorus, outro. */
export function synthSong({ bpm = 124, root = 57, minor = true, seed = 1, short = false } = {}) {
  const beat = 60 / bpm, plan = short
    ? [["intro", 8], ["verse", 8], ["break", 4], ["chorus", 8], ["verse", 8], ["chorus", 8], ["outro", 8]]
    : [["intro", 8], ["verse", 16], ["break", 8], ["chorus", 16], ["verse", 16], ["break", 8], ["chorus", 16], ["outro", 16]];
  const bars = plan.reduce((s, p) => s + p[1], 0), n = Math.ceil((bars * 4 * beat + 1) * SR);
  const L = new Float32Array(n), R = new Float32Array(n);
  let s = seed * 7919 + 1;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const add = (t, len, f, gl, gr = gl) => {
    const a = Math.round(t * SR), m = Math.round(len * SR);
    for (let i = 0; i < m && a + i < n; i++) { const v = f(i / SR, i / m); L[a + i] += v * gl; R[a + i] += v * gr; }
  };
  const kick = (t) => add(t, 0.28, (x) => Math.sin(2 * Math.PI * (48 * x + 9 * (1 - Math.exp(-x * 32)))) * Math.exp(-x * 11), 0.55);
  const snare = (t) => { let z = 0; add(t, 0.18, (x) => { const w = rnd() * 2 - 1, h = w - z; z = w; return (h * 0.6 + Math.sin(2 * Math.PI * 190 * x) * 0.5) * Math.exp(-x * 22); }, 0.28); };
  const hat = (t, g) => { let z = 0; add(t, 0.05, (x) => { const w = rnd() * 2 - 1, h = w - z; z = w; return h * Math.exp(-x * 90); }, g * 0.8, g); };
  const prog = minor ? [[0, 3, 7], [-4, 0, 3], [3, 7, 10], [-2, 2, 5]] : [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]];
  const scale = minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const hook = [...Array(16)].map(() => scale[Math.floor(rnd() * 7)] + 12), line = [...Array(16)].map(() => scale[Math.floor(rnd() * 5)] + 12);
  let bar = 0;
  for (const [kind, len] of plan) {
    for (let b = 0; b < len; b++, bar++) {
      const t0 = bar * 4 * beat, ch = prog[bar % 4], full = kind === "chorus", drums = kind !== "break";
      for (let q = 0; q < 4; q++) {
        const t = t0 + q * beat;
        if (drums) { kick(t); if (q % 2 && kind !== "intro") snare(t); }
        for (let h = 0; h < 2; h++) if (kind !== "break" || b >= len / 2) hat(t + h * beat / 2, h ? 0.12 : 0.07);
        if (kind === "verse" || full) for (let h = 0; h < 2; h++) add(t + (h * beat) / 2, beat * 0.45, (x, u) => Math.tanh(2 * Math.sin(2 * Math.PI * note(root + ch[0] - 24) * x)) * (1 - u), 0.24);
      }
      const pad = kind === "intro" || kind === "outro" ? 0.02 : full ? 0.055 : 0.035;
      ch.forEach((c, k) => add(t0, 4 * beat, (x, u) => {
        const f = note(root + c), w = 2 * Math.PI * f * x;
        return (Math.sin(w) + 0.5 * Math.sin(2 * w + k) + 0.3 * Math.sin(3 * w)) * Math.min(1, u * 20, (1 - u) * 20);
      }, k === 1 ? pad * 1.5 : pad, k === 2 ? pad * 1.5 : pad));
      // A wobbling, harmonic lead in the centre stands in for a singer
      if (kind === "verse" || full) for (let k = 0; k < 4; k++) {
        const m = (full ? hook : line)[(bar % 4) * 4 + k], f = note(root + m);
        if (!full && (bar % 4 === 3 || k === 3)) continue;
        let ph = 0;
        add(t0 + k * beat, beat * 0.9, (x, u) => { ph += (2 * Math.PI * f * (1 + 0.008 * Math.sin(2 * Math.PI * 5.5 * x))) / SR; let v = 0; for (let h = 1; h <= 7; h++) v += Math.sin(ph * h) / h; return v * Math.min(1, u * 12, (1 - u) * 6); }, full ? 0.16 : 0.12);
      }
    }
  }
  let pk = 0;
  for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
  for (let i = 0; i < n; i++) { L[i] *= 0.9 / pk; R[i] *= 0.9 / pk; }
  return { L, R, sr: SR, plan, beat };
}

export const DEMO = [
  { name: "Demo A · 124 BPM", bpm: 124, root: 57, minor: true, seed: 3 },
  { name: "Demo B · 126 BPM", bpm: 126, root: 52, minor: true, seed: 8 },
  { name: "Demo C · 121 BPM", bpm: 121, root: 60, minor: false, seed: 5 },
  { name: "Demo D · 92 BPM", bpm: 92, root: 50, minor: true, seed: 11 },
];
