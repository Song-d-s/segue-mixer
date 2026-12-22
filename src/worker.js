// Runs the heavy work off the page: analysis, planning and rendering. Song audio is requested when needed and only
// the last few songs are kept, so long mixes do not fill the memory.
import { analyze } from "./analyze.js";
import { bestOrder, planSet } from "./plan.js";
import { SR, layout, renderSpan } from "./render.js";
import { DEMO, synthSong } from "./synth.js";

const cache = new Map(), waiting = new Map();
function getPcm(id) {
  if (cache.has(id)) { const v = cache.get(id); cache.delete(id); cache.set(id, v); return v; }
  return new Promise((ok, no) => { waiting.set(id, { ok, no }); postMessage({ need: id }); });
}
function keep(id, pcm) { cache.set(id, pcm); while (cache.size > 3) cache.delete(cache.keys().next().value); }

let lay = null, ids = [];
const jobs = {
  analyze({ id, L, R }) { const pcm = { L, R, sr: SR }, a = analyze(pcm); keep(id, pcm); return a; },
  demo({ id, k }) { const pcm = synthSong({ ...DEMO[k], short: true }), a = analyze(pcm); keep(id, pcm); return a; },
  order({ songs, opt }) { return bestOrder(songs, opt); },
  plan({ songs, opt, fixed, ids: list }) {
    const plans = planSet(songs, opt, fixed);
    lay = layout(songs, plans); ids = list;
    return { plans, total: lay.total, voices: lay.voices.map(({ i, start, len, outAt, inn, out }) => ({ i, start, len, outAt, inn, out })) };
  },
  async render({ t0, t1 }) { const l = lay, list = ids; return renderSpan(l, (i) => getPcm(list[i]), Math.max(0, t0), Math.min(l.total, t1)); },
};

let queue = Promise.resolve();
onmessage = ({ data: m }) => {
  if (m.pcm !== undefined) { // answer to a request for audio
    const w = waiting.get(m.pcm);
    waiting.delete(m.pcm);
    if (m.error) return w?.no(new Error(m.error));
    const pcm = m.k !== undefined ? synthSong({ ...DEMO[m.k], short: true }) : { L: m.L, R: m.R, sr: SR };
    keep(m.pcm, pcm);
    return w?.ok(pcm);
  }
  queue = queue.then(async () => {
    try { const r = await jobs[m.job](m); postMessage({ re: m.re, ok: r }, r instanceof Int16Array ? [r.buffer] : []); }
    catch (e) { postMessage({ re: m.re, error: String(e?.message || e) }); }
  });
};
