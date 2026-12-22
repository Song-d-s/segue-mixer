// Decides how one song goes into the next: where to leave, where to enter, how long, which loop, which style.
// Every option gets a cost (lower is better). The best one wins, and `why` keeps the reasons in plain words.
import { clamp } from "./dsp.js";
import { at, meanOf } from "./analyze.js";

export const MAX_OVERLAP = 40; // seconds
export const STYLES = {
  swap: "Bass swap", late: "Late bass", split: "Three-band swap", filter: "Filter out", drop: "Drop landing",
  echo: "Echo cut", wash: "Reverb out", fade: "Plain fade",
};
export const BEAT_STYLES = ["swap", "late", "split", "filter", "drop", "echo", "fade"];
export const FREE_STYLES = ["echo", "wash", "fade"];

// A loop is a list of blocks: `beats` = length of the repeated piece, start/end = share of the transition.
export const LOOPS = {
  none: { name: "No loop" },
  four: { name: "Loop 4 bars", cost: 0.45, blocks: [{ beats: 16, start: 0, end: 1 }] },
  phrase: { name: "Loop 8 bars", cost: 0.3, blocks: [{ beats: 32, start: 0, end: 1 }], why: "a whole 8-bar phrase of the old song keeps running" },
  latter: { name: "Late loop", cost: 0.3, blocks: [{ beats: 16, start: 0.5, end: 1 }], why: "the old song plays on first, then its last phrase repeats" },
  build: { name: "Build-up loop", cost: 0.55, build: true, why: "the loop gets shorter and shorter and builds tension",
    blocks: [{ beats: 16, start: 0, end: 0.5 }, { beats: 8, start: 0.5, end: 0.75 }, { beats: 4, start: 0.75, end: 0.875 }, { beats: 2, start: 0.875, end: 1 }] },
  chorus: { name: "Chorus loop", cost: 0.5, hook: true, blocks: [{ beats: 16, start: 0, end: 1 }], why: "the chorus of the old song loops over the new intro" },
};
const AUTO_LOOPS = Object.keys(LOOPS);

/** Pieces of the old song during the transition: free running or repeated (`len` set). Times in seconds. */
export function loopSegs(def, sA, D, beat) {
  const segs = [];
  let t = 0, cur = sA, L = null;
  for (const b of def.blocks || []) {
    const s = b.start * D, e = b.end * D;
    if (s > t + 1e-6) { segs.push({ t0: t, t1: s, p0: cur }); cur += s - t; L = null; }
    L ??= cur;
    segs.push({ t0: s, t1: e, p0: L, len: b.beats * beat });
    t = e;
  }
  return segs;
}
/** Position in the old song, t seconds into the transition. */
export function posInA(p, t) {
  for (const g of p.segs || []) if (t < g.t1 - 1e-6) return t < g.t0 ? p.sA + t : g.p0 + (g.len ? (t - g.t0) % g.len : t - g.t0);
  return p.segs?.length ? p.endA : p.sA + t;
}

export function keyCost(a, b) {
  if (!a || !b) return 1.5;
  const d = Math.min(Math.abs(a.num - b.num), 12 - Math.abs(a.num - b.num));
  if (a.letter === b.letter) return d === 0 ? 0 : d === 1 ? 0.5 : d === 2 ? 2 : 3 + d * 0.3;
  return d === 0 ? 0.5 : d === 1 ? 2.5 : 3.5;
}

const LEN_BIAS = { short: 0.35, balanced: 0, long: -0.35 };

function evalCand(A, B, iA, iB, bars, ctx, loop) {
  const sA = A.downbeats[iA], sB = B.downbeats[iB];
  if (sA == null || sB == null || sA < ctx.minOut) return null;
  const beat = ctx.beat;
  if (beat && (iB + bars >= B.downbeats.length)) return null;
  const barA = iA + bars < A.downbeats.length ? (A.downbeats[iA + bars] - sA) / bars : A.barLen;
  const D = beat ? bars * barA : bars, endB = beat ? B.downbeats[iB + bars] : sB + D, sp = (endB - sB) / D;
  if (D > MAX_OVERLAP) return null;
  const def = LOOPS[loop];
  let segs = null, endA = sA + D, first = null;
  if (def.blocks) {
    segs = loopSegs(def, sA, D, barA / 4);
    first = segs.find((g) => g.len);
    if (first.t1 - first.t0 < first.len * 1.25) return null; // it has to repeat audibly
    endA = Math.max(...segs.map((g) => g.p0 + (g.len ? Math.min(g.len, g.t1 - g.t0) : g.t1 - g.t0)));
  }
  if (endA > A.dur - 0.05 || endB > B.dur * 0.7) return null;
  const c = { iA, iB, sA, sB, D, bars, sp, endA, endB, segs, loop, beat };
  let vo = 0, both = 0, bass = 0, mid = 0, n = 0;
  for (let t = 0; t <= D; t += 0.25) {
    const ta = posInA(c, t), tb = sB + t * sp, va = at(A.voc, ta), vb = at(B.voc, tb), w = 1 - Math.abs(t / D - 0.5) * 1.2;
    vo += Math.min(va, vb) * w; if (va > 0.5 && vb > 0.5) both += 0.25;
    bass += Math.min(at(A.low, ta), at(B.low, tb)) * w; mid += Math.min(at(A.mid, ta), at(B.mid, tb)) * w; n += w;
  }
  vo /= n; bass /= n; mid /= n;
  const tail = A.dur - endA;
  let cut, cost = 0;
  if (first) {
    const e = first.p0 + first.len, en = meanOf(A.en, first.p0, e) / A.enMean;
    cut = Math.max(meanOf(A.voc, e - 0.4, e + 0.2), meanOf(A.voc, first.p0 - 0.3, first.p0 + 0.3)); // singing across the seam
    cost += def.cost + meanOf(A.voc, first.p0, e) * (def.hook ? 0.4 : 1.6);
    cost += def.hook ? -(A.hook[iA] || 0) * 1.8 : Math.max(0, 0.75 - en) * 2.2; // a thinned-out ending makes a dull loop
  } else {
    cut = tail > 3 ? meanOf(A.voc, endA - 0.3, endA + 1.5) : 0;
    cost += Math.max(0, meanOf(A.en, sA, endA) / A.enMean - 0.9) * 1.2;
  }
  const midSentence = sB > 1.5 ? meanOf(B.voc, sB - 1.2, sB) : 0;
  const tol = Math.max(0.15, B.barLen / 8), landing = beat ? endB : sB;
  const drop = B.dropIdx.some((i) => Math.abs(B.downbeats[i] - landing) < tol);
  cost += vo * 9 + Math.min(both, 12) * 0.35 + cut * 2.2 + midSentence * 2;
  cost += bass * (beat ? 1.3 : 3) + (ctx.kc > 1 ? mid * ctx.kc * 1.3 : 0);
  cost += (Math.max(0, tail - 15) / 25) * 2 * (def.hook ? 0.15 : first ? 0.55 : 1) + (Math.max(0, sB - 25) / 25) * 2 * (drop && !beat ? 0.4 : 1);
  if (beat) cost += (1 - A.phrase[iA]) * 0.9 + (1 - B.phrase[iB]) * 0.9 + (bars === 4 ? 0.35 : 0);
  if (drop) cost -= beat ? (def.build ? 1.7 : 1) : 1.2;
  cost += LEN_BIAS[ctx.length] * (beat ? Math.log2(bars / 4) : Math.log2(D / 2)) + ctx.base;
  return Object.assign(c, { cost, vo, both, bass, mid, cut, midSentence, drop, tail,
    startB: meanOf(B.en, sB, sB + Math.min(4, D * 0.3)) / B.enMean, introBass: meanOf(B.low, sB, sB + (endB - sB) / 2) });
}

/**
 * Best transition from A to B, or null if nothing fits.
 * opt: length ("short" | "balanced" | "long"), minOut (earliest exit in A), coarse, and fixed choices: bars, loop, style, beat
 */
export function planPair(A, B, opt = {}, recent = []) {
  if (!A?.ok || !B?.ok) return null;
  const pct = (Math.abs(A.bpm - B.bpm) / A.bpm) * 100, kc = keyCost(A.cam, B.cam);
  const canBeat = pct <= 8 && A.steady >= 0.7 && B.steady >= 0.7, beat = opt.beat ?? canBeat;
  const ctx = { beat, kc, minOut: opt.minOut ?? 0, length: opt.length || "balanced",
    base: (beat ? pct * 0.08 : 2.5 + Math.min(pct, 40) * 0.03) + kc * 0.45 };
  const barsList = opt.bars ? [opt.bars] : beat ? [4, 8, 16] : [2, 3, 4, 6, 8];
  const loops = !beat || opt.coarse ? ["none"] : opt.loop ? [opt.loop] : AUTO_LOOPS;
  const step = opt.coarse ? 2 : 1;
  let best = null;
  const take = (c) => { if (c && (!best || c.cost < best.cost)) best = c; };
  for (const bars of barsList) {
    const ins = [...new Set([...B.inIdx, ...(beat ? B.dropIdx.map((k) => k - bars).filter((k) => k >= 0) : B.dropIdx)])];
    for (const lp of loops) {
      const outs = LOOPS[lp].hook ? A.hookIdx : A.outIdx;
      for (let a = 0; a < outs.length; a += step) for (let b = 0; b < ins.length; b += step) take(evalCand(A, B, outs[a], ins[b], bars, ctx, lp));
    }
  }
  if (!best && opt.loop && opt.loop !== "none") return planPair(A, B, { ...opt, loop: "none" }, recent);
  if (!best) {
    if (opt.minOut) return planPair(A, B, { ...opt, minOut: undefined, bars: undefined, late: opt.minOut }, recent);
    return null;
  }
  if (!opt.coarse) {
    const b0 = best;
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) take(evalCand(A, B, b0.iA + a, b0.iB + b, b0.bars, ctx, b0.loop));
  }
  if (opt.late && best.sA < opt.late) return null; // would leave before the previous transition is over
  Object.assign(best, { kc, pct });
  best.style = opt.style && (beat ? BEAT_STYLES : FREE_STYLES).includes(opt.style) ? opt.style : chooseStyle(best, A, B, recent);
  best.quality = clamp(Math.round(100 - Math.max(0, best.cost) * 9), 3, 100);
  best.why = reasons(best);
  return best;
}

function chooseStyle(c, A, B, recent) {
  const s = {}, add = (k, v) => (s[k] = (s[k] || 0) + v);
  const jump = c.startB - meanOf(A.en, c.sA, c.endA) / A.enMean;
  if (c.beat) {
    add("swap", 1 + (c.bass > 0.3 ? 0.4 : 0));
    if (c.drop) add("drop", 1.6 + (LOOPS[c.loop].build ? 0.6 : 0));
    if (c.bars >= 16 && c.introBass < 0.35) add("late", 1.35);
    if (c.kc > 1.2 && c.mid > 0.3) add("split", 1 + c.mid);
    add("filter", 0.7 + c.vo * 2 + (c.kc > 1 ? 0.3 : 0));
    if (c.loop === "none" && !c.drop && c.bars <= 8 && c.startB > 1.1 && jump > 0.1) add("echo", 1.5);
  } else {
    add("fade", 0.6);
    add("echo", 0.8 + (c.startB > 0.9 ? 0.6 : 0) + (c.drop ? 0.4 : 0) + (c.cut > 0.2 ? 0.3 : 0));
    add("wash", 0.8 + (c.startB < 0.7 ? 0.8 : 0));
  }
  for (const r of recent) if (s[r]) s[r] -= 0.25; // variety
  return Object.entries(s).sort((a, b) => b[1] - a[1])[0][0];
}

function reasons(c) {
  const w = [];
  if (c.drop) w.push(c.beat ? "the new song's drop lands exactly at the end" : "the new song starts right on its drop");
  if (LOOPS[c.loop].why) w.push(LOOPS[c.loop].why);
  if (c.style === "late") w.push("the new bass waits until the end");
  if (c.style === "split") w.push("bass, mids and highs change hands one after another, because the keys rub");
  w.push(c.both < 0.5 ? "no two voices at once" : `voices may overlap for ${c.both.toFixed(1)} s`);
  if (!c.beat) w.push(c.pct > 8 ? `tempo differs by ${Math.round(c.pct)} %, so no beat matching` : "no steady beat to match");
  else if (c.pct > 0.3) w.push(`new song starts ${Math.abs((c.sp - 1) * 100).toFixed(1)} % ${c.sp > 1 ? "faster" : "slower"}, then eases back to its own tempo`);
  if (c.cut > 0.45) w.push("may cut into a sung line");
  return w;
}

const GLIDE = 8; // bars the new song needs to ease back to its own tempo
export const glideOf = (p, B) => (p.beat && Math.abs(p.sp - 1) > 0.001 ? GLIDE * B.barLen : 0);

/** Transitions for a fixed order. `fixed[i]` may hold choices the user made for transition i. */
export function planSet(songs, opt = {}, fixed = []) {
  const out = [];
  for (let i = 0; i + 1 < songs.length; i++) {
    const prev = out[i - 1], minOut = prev ? prev.endB + glideOf(prev, songs[i]) + 4 * (songs[i].barLen || 2) : 0;
    out.push(planPair(songs[i], songs[i + 1], { ...opt, ...fixed[i], minOut }, out.slice(-3).filter(Boolean).map((p) => p.style)));
  }
  return out;
}

/** Order with the best sum of transitions: nearest neighbour from several starts, then 2-opt and moving single songs. */
export function bestOrder(songs, opt = {}, tick = () => {}) {
  const n = songs.length;
  if (n < 3) return [...songs.keys()];
  const M = songs.map((a, i) => {
    tick(i / n);
    return songs.map((b, j) => {
      if (i === j) return 0;
      const p = planPair(a, b, { ...opt, coarse: true });
      const de = (b.enMean || 0.3) - (a.enMean || 0.3);
      return (p ? p.cost : 9) + Math.abs(de) * 1.5;
    });
  });
  const cost = (o) => o.reduce((s, x, i) => s + (i ? M[o[i - 1]][x] : 0), 0);
  let best = null, bc = Infinity;
  for (let s = 0; s < Math.min(n, 12); s++) {
    let o = [s];
    while (o.length < n) { const l = o[o.length - 1]; let nx = -1; for (let j = 0; j < n; j++) if (!o.includes(j) && (nx < 0 || M[l][j] < M[l][nx])) nx = j; o.push(nx); }
    let c = cost(o), better = true;
    while (better) {
      better = false;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const a = o.slice(), [x] = a.splice(i, 1); a.splice(j, 0, x);
        const b = i < j ? [...o.slice(0, i), ...o.slice(i, j + 1).reverse(), ...o.slice(j + 1)] : a;
        for (const q of [a, b]) { const cq = cost(q); if (cq < c - 1e-9) { o = q; c = cq; better = true; } }
      }
    }
    if (c < bc) { bc = c; best = o; }
  }
  return best;
}
