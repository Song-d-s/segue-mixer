import test from "node:test";
import assert from "node:assert/strict";
import { DEMO, synthSong } from "../src/synth.js";
import { analyze } from "../src/analyze.js";
import { BEAT_STYLES, FREE_STYLES, LOOPS, bestOrder, keyCost, loopSegs, planPair, planSet, posInA } from "../src/plan.js";
import { SR, layout, renderSpan, spans } from "../src/render.js";
import { lowpass } from "../src/dsp.js";
import { tracklist } from "../src/tracklist.js";

const songs = DEMO.map((d) => { const pcm = synthSong({ ...d, short: true }); return { d, pcm, a: analyze(pcm) }; });
const [A, B, C, D] = songs.map((s) => s.a);
const pcmOf = (list) => (i) => list[i].pcm;

test("finds tempo, beats and the first beat of the bar", () => {
  for (const { d, pcm, a } of songs) {
    assert.ok(Math.abs(a.bpm - d.bpm) < 0.05, `${d.name}: ${a.bpm}`);
    for (const b of a.beats) { const k = b / pcm.beat; assert.ok(Math.abs(k - Math.round(k)) * pcm.beat < 0.02, `${d.name}: beat at ${b}`); }
    const bar = 4 * pcm.beat, first = a.downbeats[0] / bar;
    assert.ok(Math.abs(first - Math.round(first)) < 0.02, `${d.name}: bar starts at ${first}`);
  }
});

test("counts half and double tempo the same way", () => {
  const fast = analyze(synthSong({ bpm: 172, root: 55, seed: 4, short: true }));
  assert.ok(Math.abs(fast.bpm - 86) < 0.05, String(fast.bpm));
});

test("hears key, singing and drops", () => {
  assert.equal(A.cam.label, "8A"); // A minor
  assert.equal(C.cam.label, "8B"); // C major
  for (const { pcm, a } of songs) {
    const bar = 4 * pcm.beat, mean = (x, y) => { let s = 0, n = 0; for (let t = x * bar; t < y * bar; t += 0.1) { s += a.voc[Math.round(t * 10)]; n++; } return s / n; };
    assert.ok(mean(20, 28) > mean(1, 7) + 0.3, "the chorus sings, the intro does not");
    assert.ok(a.dropIdx.some((i) => Math.abs(a.downbeats[i] / bar - 20) < 0.1), "drop at bar 20");
  }
});

test("matches the beat when the tempos are close, and only then", () => {
  assert.equal(planPair(A, B).beat, true);
  assert.equal(planPair(A, D).beat, false);
  assert.ok(BEAT_STYLES.includes(planPair(A, B).style));
  assert.ok(FREE_STYLES.includes(planPair(A, D).style));
});

test("does not let two voices sing over each other", () => {
  for (const x of [A, B, C]) for (const y of [A, B, C]) if (x !== y) assert.ok(planPair(x, y).both < 3);
});

test("loops repeat at least a bar's worth of song and stay inside it", () => {
  for (const [id, def] of Object.entries(LOOPS)) {
    if (!def.blocks) continue;
    const p = planPair(A, B, { loop: id });
    if (p.loop !== id) continue;
    for (let t = 0; t < p.D; t += 0.1) { const x = posInA(p, t); assert.ok(x >= p.sA - 1e-6 && x <= A.dur, `${id} at ${t}: ${x}`); }
  }
  const segs = loopSegs(LOOPS.latter, 100, 16, 0.5);
  assert.deepEqual(segs.map((g) => [g.t0, g.t1, g.p0, g.len]), [[0, 8, 100, undefined], [8, 16, 108, 8]]);
});

test("key distance follows the Camelot wheel", () => {
  const k = (num, letter) => ({ num, letter });
  assert.equal(keyCost(k(8, "A"), k(8, "A")), 0);
  assert.equal(keyCost(k(12, "A"), k(1, "A")), keyCost(k(1, "A"), k(2, "A")));
  assert.ok(keyCost(k(8, "A"), k(2, "A")) > keyCost(k(8, "A"), k(8, "B")));
});

test("the order keeps every song exactly once", () => {
  assert.deepEqual(bestOrder([A, B, C, D]).sort(), [0, 1, 2, 3]);
});

test("transitions of one song never overlap", () => {
  const list = [A, B, C, D], plans = planSet(list);
  for (let i = 1; i < plans.length; i++) assert.ok(plans[i].sA > plans[i - 1].endB);
});

/** How strongly the kick drum starts, every 5 ms. */
function kickCurve(i16) {
  const f = lowpass(60, SR), g = lowpass(60, SR), H = 220, e = new Float32Array(Math.floor(i16.length / 2 / H));
  for (let i = 0; i < e.length * H; i++) { const v = g(f(i16[2 * i] / 32768)); e[Math.floor(i / H)] += v * v; }
  return e.map((v, i) => (i ? Math.max(0, Math.sqrt(v) - Math.sqrt(e[i - 1])) : 0));
}

test("both songs hit the beat together during a matched transition", async () => {
  const pair = [songs[0], songs[1]], plans = planSet([A, B], { length: "long" }, [{ style: "fade", loop: "none" }]), lay = layout([A, B], plans);
  assert.ok(plans[0].beat && Math.abs(plans[0].sp - 1) > 0.01);
  const from = lay.voices[1].start, to = from + plans[0].D, z = new Float32Array(pair[0].pcm.L.length + SR), silent = { L: z, R: z };
  const only = async (k) => { const l = layout([A, B], plans); return kickCurve(await renderSpan(l, (i) => (i === k ? pair[i].pcm : silent), from, to)); };
  const x = await only(0), y = await only(1), beat = Math.round((60 / A.bpm) * 200);
  let best = -1, at = 0;
  for (let lag = -beat >> 1; lag <= beat / 2; lag++) { let s = 0; for (let i = beat; i < x.length - beat; i++) s += x[i] * (y[i + lag] || 0); if (s > best) { best = s; at = lag; } }
  assert.ok(Math.abs(at) * 5 <= 15, `kick drums are ${at * 5} ms apart`);
});

test("rendering in pieces gives the same sound as rendering in one go", async () => {
  for (const style of ["filter", "drop", "echo"]) {
    const plans = planSet([A, B], {}, [{ style, loop: style === "filter" ? "phrase" : undefined }]), lay = layout([A, B], plans), get = pcmOf([songs[0], songs[1]]);
    const t = lay.voices[1].start, whole = await renderSpan(lay, get, t - 4, t + 20);
    const parts = [await renderSpan(lay, get, t - 4, t + 7), await renderSpan(lay, get, t + 7, t + 20)];
    const joined = new Int16Array(whole.length);
    joined.set(parts[0]); joined.set(parts[1], parts[0].length);
    let diff = 0;
    for (let i = 0; i < whole.length; i++) diff = Math.max(diff, Math.abs(whole[i] - joined[i]));
    assert.ok(diff <= 40, `${style}: ${diff}`);
  }
});

test("every style renders without clipping, silence or clicks", async () => {
  for (const [other, styles] of [[1, BEAT_STYLES], [3, FREE_STYLES]]) for (const style of styles) {
    const pair = [songs[0], songs[other]], plans = planSet(pair.map((s) => s.a), {}, [{ style }]), lay = layout(pair.map((s) => s.a), plans);
    assert.equal(plans[0].style, style);
    const x = await renderSpan(lay, pcmOf(pair), lay.voices[1].start - 1, lay.voices[1].start + plans[0].D + 3);
    let peak = 0, quiet = 0, run = 0;
    for (const v of x) { peak = Math.max(peak, Math.abs(v)); run = Math.abs(v) < 30 ? run + 1 : 0; quiet = Math.max(quiet, run); }
    assert.ok(peak < 32700, `${style} peak ${peak}`);
    assert.ok(quiet < SR * 0.8, `${style} is silent for ${(quiet / SR / 2).toFixed(2)} s`);
  }
});

test("outside the transitions the songs stay untouched", async () => {
  const lay = layout([A, B], planSet([A, B])), x = await renderSpan(lay, pcmOf([songs[0], songs[1]]), 20, 21), { L } = songs[0].pcm;
  for (let i = 0; i < SR; i += 97) assert.ok(Math.abs(x[2 * i] / 32767 - L[20 * SR + i] * A.gain) < 0.02 || Math.abs(L[20 * SR + i] * A.gain) > 0.84);
});

test("spans cover the whole mix and songs without a beat still play", () => {
  const flat = { ok: false, dur: 10, bpm: 120, gain: 1 }, plans = planSet([A, flat, B]);
  assert.deepEqual(plans, [null, null]);
  const lay = layout([A, flat, B], plans), sp = spans(lay);
  assert.ok(Math.abs(lay.total - (A.dur + 10 + B.dur)) < 1e-6);
  assert.equal(sp[0][0], 0);
  assert.equal(sp.at(-1)[1], lay.total);
  assert.match(tracklist(["One", "Two", "Three"], lay), /0:00 {2}One\n {6}no transition/);
});
