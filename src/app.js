// The page: collects songs, shows the plan, plays and saves the mix. Nothing is uploaded anywhere.
import { SR, CURVES } from "./render.js";
import { BEAT_STYLES, FREE_STYLES, LOOPS, STYLES, posInA } from "./plan.js";
import { STEP } from "./analyze.js";
import { DEMO } from "./synth.js";
import { wavHeader } from "./dsp.js";
import { clock, tracklist } from "./tracklist.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const INK = "#121412", FOG = "#dfe3de", HOT = "#ff2e7e", calm = matchMedia("(prefers-reduced-motion: reduce)");

// ---- worker -----------------------------------------------------------------------------------------------------
const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
const open = new Map();
let calls = 0, nextId = 1;
const ask = (job, data = {}, move = []) => new Promise((ok, no) => { open.set(++calls, { ok, no }); worker.postMessage({ job, re: calls, ...data }, move); });
worker.onmessage = async ({ data: m }) => {
  if (m.need !== undefined) {
    const s = songs.find((x) => x.id === m.need) || gone.get(m.need);
    if (s?.demo !== undefined) return worker.postMessage({ pcm: m.need, k: s.demo });
    try { const p = await decode(s.file); worker.postMessage({ pcm: m.need, ...p }, [p.L.buffer, p.R.buffer]); }
    catch { worker.postMessage({ pcm: m.need, error: `Could not read ${s?.name || "a song"} again` }); }
    return;
  }
  const w = open.get(m.re);
  open.delete(m.re);
  m.error ? w.no(new Error(m.error)) : w.ok(m.ok);
};
worker.onerror = () => say("The mixer could not start. Try a current version of Firefox, Chrome, Edge or Safari.");

async function decode(file) {
  const buf = await new OfflineAudioContext(2, 1, SR).decodeAudioData(await file.arrayBuffer());
  const L = buf.getChannelData(0).slice(), R = buf.numberOfChannels > 1 ? buf.getChannelData(1).slice() : L.slice();
  return { L, R };
}

// ---- songs ------------------------------------------------------------------------------------------------------
let songs = [], mix = null, busy = 0, version = 0;
const gone = new Map(), fixed = new Map(); // choices made by hand, per pair of songs
const pair = (i) => songs[i].id + ">" + songs[i + 1].id;
let sayTimer = 0;
const say = (t = "", ms = 0) => { clearTimeout(sayTimer); $("say").textContent = t; $("say").style.bottom = $("bar").offsetHeight + "px"; if (ms) sayTimer = setTimeout(say, ms); };
const ready = () => songs.every((s) => s.a);

async function add(list) {
  if (!list.length) return;
  stop();
  const fresh = list.map((x) => ({ id: nextId++, ...x }));
  songs.push(...fresh); mix = null; busy++;
  document.body.classList.add("has"); $("bar").hidden = false;
  show();
  const bad = [];
  for (const [i, s] of fresh.entries()) {
    if (!songs.includes(s)) continue;
    say(`Listening to ${s.name} (${i + 1} of ${fresh.length})`);
    try {
      if (s.demo !== undefined) s.a = await ask("demo", { id: s.id, k: s.demo });
      else { const p = await decode(s.file); if (p.L.length < SR * 5) throw 0; s.a = await ask("analyze", { id: s.id, ...p }, [p.L.buffer, p.R.buffer]); }
      if (busy === 1) show();
    } catch { bad.push(s.name); songs = songs.filter((x) => x !== s); }
  }
  busy--;
  if (busy) return;
  if (songs.length > 2) await sort(); else await plan();
  if (!mix || bad.length) say(bad.length ? `Could not read ${bad.join(", ")}` : songs.length < 2 ? "Add at least one more song" : "");
}
async function sort() {
  say("Finding the best order");
  const now = songs, v = ++version, o = await ask("order", { songs: now.map((s) => s.a), opt: { length: $("length").value } });
  if (v !== version || now.some((s, i) => s !== songs[i])) return;
  songs = o.map((i) => now[i]);
  await plan();
}
async function plan() {
  if (!ready()) return;
  const v = ++version;
  stop(); mix = null;
  if (songs.length > 1) {
    say("Planning the transitions");
    const m = await ask("plan", { songs: songs.map((s) => s.a), ids: songs.map((s) => s.id), opt: { length: $("length").value }, fixed: songs.slice(1).map((_, i) => fixed.get(pair(i))) });
    if (v !== version) return;
    mix = m; at = 0;
  }
  say(songs.length === 1 ? "Add at least one more song" : "");
  show();
}
const change = (f) => { stop(); f(); mix = null; show(); if (!busy) plan(); };

// ---- page -------------------------------------------------------------------------------------------------------
let seams = [];
function show() {
  seams = [];
  const root = $("mix"), focus = document.activeElement?.dataset?.key;
  root.replaceChildren();
  songs.forEach((s, i) => {
    const tone = i % 2 ? "fog" : "ink", a = s.a, v = mix?.voices[i];
    const facts = a ? [["Tempo", a.bpm.toFixed(a.bpm % 1 < 0.05 || a.bpm % 1 > 0.95 ? 0 : 1)], ["Key", `${a.cam.label} ${a.cam.name}`], ["Length", clock(a.dur)], ...(v ? [["Starts at", clock(v.start)]] : [])] : [["", "listening"]];
    const btn = (key, label, text, off, f) => { const b = el("button", { type: "button", textContent: text, title: label, disabled: off, onclick: () => change(f) }); b.setAttribute("aria-label", `${label}: ${s.name}`); b.dataset.key = key + s.id; return b; };
    root.append(el("section", { className: `song ${tone}${s.name.length > 26 ? " long" : ""}${a ? "" : " wait"}` },
      el("h2", { textContent: s.name }),
      el("dl", {}, ...facts.map(([k, x]) => el("div", {}, el("dt", { textContent: k }), el("dd", { textContent: x })))),
      el("nav", {}, btn("u", "Move up", "↑", !i, () => { [songs[i - 1], songs[i]] = [songs[i], songs[i - 1]]; }),
        btn("d", "Move down", "↓", i === songs.length - 1, () => { [songs[i + 1], songs[i]] = [songs[i], songs[i + 1]]; }),
        btn("x", "Remove", "✕", false, () => { gone.set(s.id, s); songs.splice(i, 1); }))));
    if (mix && i < songs.length - 1) root.append(mix.plans[i] ? seam(i) : el("section", { className: `seam none ${i % 2 ? "ink" : "fog"}`, textContent: "No transition possible here (too short, or no clear beat). The next song simply follows." }));
  });
  if (focus) root.querySelector(`[data-key="${focus}"]`)?.focus({ preventScroll: true });
  for (const id of ["play", "save"]) $(id).disabled = !mix;
  $("sort").disabled = songs.length < 3 || !ready();
  if (!songs.length) { document.body.classList.remove("has"); $("bar").hidden = true; say(); hero(0); }
  draw();
}
function seam(i) {
  const p = mix.plans[i], f = fixed.get(pair(i)) || {}, v = mix.voices[i + 1];
  const canvas = el("canvas");
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", `Transition from ${songs[i].name} to ${songs[i + 1].name}: highs, mids and bass change over one by one`);
  const set = (k, x) => { const n = { ...f }; if (x) n[k] = x; else delete n[k]; fixed.set(pair(i), n); plan(); };
  const choose = (label, k, options, auto) => {
    const s = el("select", { onchange: () => set(k, k === "bars" ? +s.value : s.value) }, el("option", { value: "", textContent: `auto (${auto})` }), ...options.map(([x, t]) => el("option", { value: x, textContent: t })));
    s.value = f[k] ?? ""; s.dataset.key = k + pair(i);
    if (s.selectedIndex < 0) s.value = "";
    return el("label", {}, label, s);
  };
  const go = el("button", { type: "button", className: "go", textContent: "Hear it", onclick: () => play(v.start - 6, v.start + p.D + 6) });
  go.dataset.key = "go" + pair(i);
  const S = { i, canvas, p, start: v.start, from: v.start - 8, to: v.start + p.D + 8 };
  canvas.onclick = (e) => { const r = canvas.getBoundingClientRect(); play(S.from + ((e.clientX - r.left) / r.width) * (S.to - S.from), S.to); };
  seams.push(S);
  const why = p.why.join("; ");
  return el("section", { className: `seam ${i % 2 ? "ink" : "fog"}` }, canvas, el("form", { onsubmit: (e) => e.preventDefault() }, go,
    choose("Style", "style", (p.beat ? BEAT_STYLES : FREE_STYLES).map((x) => [x, STYLES[x]]), STYLES[p.style]),
    choose("Length", "bars", p.beat ? [4, 8, 16].map((n) => [n, n + " bars"]) : [2, 3, 4, 6, 8].map((n) => [n, n + " seconds"]), p.beat ? p.bars + " bars" : p.D + " s"),
    ...(p.beat ? [choose("Loop", "loop", Object.entries(LOOPS).map(([k, l]) => [k, l.name]), LOOPS[p.loop].name)] : []),
    el("p", { className: "why", textContent: why[0].toUpperCase() + why.slice(1) + "." })));
}

// ---- drawing ----------------------------------------------------------------------------------------------------
function fit(c) {
  const d = Math.min(2, devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
  const g = c.getContext("2d");
  g.setTransform(d, 0, 0, d, 0, 0);
  return [g, w, h];
}
const val = (arr, t) => (t < 0 || t > (arr.length - 1) * STEP ? 0 : arr[Math.round(t / STEP)]);
/** The seam: three rows (highs, mids, bass). In each, the new song's tone rises exactly as its volume does. */
function paintSeam(S) {
  const [g, w, h] = fit(S.canvas), { p, i } = S, A = songs[i].a, B = songs[i + 1].a, cv = CURVES[p.style], [old, neu] = i % 2 ? [FOG, INK] : [INK, FOG];
  const rows = [[A.high, B.high, 2, 0, 0.24], [A.mid, B.mid, 1, 0.24, 0.34], [A.low, B.low, 0, 0.58, 0.42]], bw = 5, span = S.to - S.from;
  g.fillStyle = old; g.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += bw) {
    const t = S.from + ((x + bw / 2) / w) * span - S.start, u = t / p.D, ga = u <= 0 ? [1, 1, 1] : u >= 1 ? [0, 0, 0] : cv.A(u), gb = u <= 0 ? [0, 0, 0] : u >= 1 ? [1, 1, 1] : cv.B(u);
    const ta = u < 0 ? p.sA + t : posInA(p, t), tb = u > 1 ? p.endB + (t - p.D) : p.sB + t * p.sp;
    for (const [ea, eb, k, y, rh] of rows) {
      const a = ga[k] ** 2, b = gb[k] ** 2, share = a + b < 0.002 ? (u > 0.5 ? 1 : 0) : b / (a + b), y0 = y * h, H = rh * h, cut = Math.round(H * (1 - share));
      if (H - cut >= 1) { g.fillStyle = neu; g.fillRect(x, y0 + cut, bw + 0.5, H - cut + 0.5); }
      // sound of each song, in the other one's tone
      const va = val(ea, ta) * Math.min(1, ga[k]), vb = val(eb, tb) * Math.min(1, gb[k]);
      if (cut > 3) { const q = Math.max(1, cut * 0.86 * va); g.fillStyle = neu; g.fillRect(x, y0 + (cut - q) / 2, bw - 2, q); }
      if (H - cut > 3) { const q = Math.max(1, (H - cut) * 0.86 * vb); g.fillStyle = old; g.fillRect(x, y0 + cut + (H - cut - q) / 2, bw - 2, q); }
    }
  }
  g.fillStyle = HOT; // where a loop starts over
  for (const s of p.segs || []) if (s.len) for (let t = s.t0; t < s.t1 - 0.01; t += s.len) g.fillRect(((S.start + t - S.from) / span) * w, 0, 3, 14);
  if (playing && now >= S.from && now <= S.to) g.fillRect(((now - S.from) / span) * w - 1.5, 0, 3, h);
}
function paintMap() {
  const [g, w, h] = fit($("map"));
  g.clearRect(0, 0, w, h);
  if (!mix) return;
  for (let x = 0; x < w; x += 3) {
    const t = (x / w) * mix.total;
    let k = 0;
    while (k + 1 < mix.voices.length && mix.voices[k + 1].start + (mix.plans[k]?.D || 0) / 2 <= t) k++;
    const v = mix.voices[k], e = val(songs[k].a.en, (v.inn ? v.inn.sB : 0) + t - v.start), q = Math.max(2, e * h * 0.9);
    g.fillStyle = FOG; g.globalAlpha = k % 2 ? 0.95 : 0.5; g.fillRect(x, (h - q) / 2, 2, q);
  }
  g.globalAlpha = 1; g.fillStyle = HOT; g.fillRect((at / mix.total) * w - 1, 0, 3, h);
}
function draw() {
  if (!songs.length) return hero(0);
  for (const S of seams) { const r = S.canvas.getBoundingClientRect(); if (r.bottom > -200 && r.top < innerHeight + 200) paintSeam(S); }
  paintMap();
  $("time").textContent = mix ? `${clock(at)} / ${clock(mix.total)}` : "";
  const s = $("over"); s.setAttribute("aria-valuemax", Math.round(mix?.total || 0)); s.setAttribute("aria-valuenow", Math.round(at)); s.setAttribute("aria-valuetext", clock(at));
}
/** Start screen: the same seam, slowly cycling through the real transition curves. */
function hero(ms) {
  const [g, w, h] = fit($("hero")), names = ["swap", "split", "late", "filter"], T = ms / 9000, name = names[Math.floor(T) % names.length], cv = CURVES[name], bw = Math.max(6, w / 180);
  const drift = calm.matches ? 0.5 : T % 1, rows = [[2, 0, 0.3], [1, 0.3, 0.32], [0, 0.62, 0.38]];
  g.fillStyle = INK; g.fillRect(0, 0, w, h);
  for (let x = 0, n = 0; x < w; x += bw, n++) {
    const u = (x / w - 1.25 + drift * 1.7) / 0.62 + 0, c = Math.min(1, Math.max(0, u)), a = cv.A(c), b = cv.B(c);
    for (const [k, y, rh] of rows) {
      const share = b[k] ** 2 / (a[k] ** 2 + b[k] ** 2 || 1), H = rh * h, cut = H * (1 - share), pulse = 0.5 + 0.5 * Math.sin(n * [0.5, 0.21, 0.09][k] + k + (calm.matches ? 0 : ms / 700));
      g.fillStyle = FOG; if (H - cut >= 1) g.fillRect(x, y * h + cut, bw + 0.6, H - cut + 0.6);
      const q = cut * 0.5 * pulse; g.globalAlpha = 0.2; g.fillRect(x, y * h + (cut - q) / 2, bw * 0.5, q);
      const r = (H - cut) * 0.5 * pulse; g.fillStyle = INK; g.fillRect(x, y * h + cut + (H - cut - r) / 2, bw * 0.5, r); g.globalAlpha = 1;
    }
  }
}

// ---- playing ----------------------------------------------------------------------------------------------------
let ac = null, playing = null, at = 0, now = 0;
function stop() {
  if (playing) { playing.on = false; for (const s of playing.src) try { s.stop(); } catch { /* already over */ } playing = null; }
  $("play").textContent = "Play"; $("play").setAttribute("aria-label", "Play mix");
}
async function play(from = at, to = mix?.total) {
  if (!mix) return;
  stop();
  ac ||= new AudioContext({ sampleRate: SR });
  const me = (playing = { on: true, src: [], t0: null }), m = mix;
  from = Math.max(0, from >= m.total - 0.5 ? 0 : from); to = Math.min(m.total, to);
  at = now = from;
  $("play").textContent = "Stop"; $("play").setAttribute("aria-label", "Stop");
  ac.resume();
  say("Getting the sound ready");
  try {
    for (let t = from, first = true; t < to && me.on; first = false) {
      const e = Math.min(to, t + (first ? 8 : 20)), x = await ask("render", { t0: t, t1: e });
      if (!me.on) return;
      if (first) say();
      const b = ac.createBuffer(2, x.length / 2, SR), L = b.getChannelData(0), R = b.getChannelData(1);
      for (let i = 0; i < L.length; i++) { L[i] = x[2 * i] / 32768; R[i] = x[2 * i + 1] / 32768; }
      const n = ac.createBufferSource();
      n.buffer = b; n.connect(ac.destination);
      me.t0 ??= ac.currentTime + 0.08 - from; // mix time + t0 = clock of the audio output
      if (ac.currentTime > me.t0 + t) me.t0 = ac.currentTime + 0.05 - t; // rendering fell behind: short pause instead of a jump
      n.start(me.t0 + t); me.src.push(n);
      if (e >= to) n.onended = () => { if (me.on) { stop(); draw(); } };
      t = e;
      while (me.on && ac.currentTime < me.t0 + t - 14) await new Promise((r) => setTimeout(r, 400)); // stay a little ahead, not a lot
    }
  } catch (err) { if (me.on) { stop(); say(err.message); } }
}
requestAnimationFrame(function tick(ms) {
  requestAnimationFrame(tick);
  if (!songs.length) { if (!calm.matches) hero(ms); return; }
  if (!playing || playing.t0 == null) return;
  at = now = Math.min(mix.total, Math.max(0, ac.currentTime - playing.t0));
  draw();
});

// ---- saving -----------------------------------------------------------------------------------------------------
function download(blob, name) {
  const a = el("a", { href: URL.createObjectURL(blob), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function save() {
  stop();
  const m = mix, parts = [], names = songs.map((s) => s.name);
  if (m.total * SR * 4 > 4e9) return say("This mix is too long for one WAV file (limit about 6 hours)");
  $("save").disabled = true;
  try {
    let bytes = 0;
    for (let t = 0; t < m.total; t += 30) {
      say(`Saving, ${Math.round((100 * t) / m.total)} %`);
      const x = await ask("render", { t0: t, t1: Math.min(m.total, t + 30) });
      if (mix !== m) return say("Saving stopped because the mix changed", 6000);
      parts.push(new Blob([x])); bytes += x.byteLength;
    }
    download(new Blob([wavHeader(bytes, SR), ...parts], { type: "audio/wav" }), "mix.wav");
    download(new Blob([tracklist(names, m)], { type: "text/plain" }), "mix.txt");
    say("Saved mix.wav and the track list", 6000);
  } catch (e) { say(e.message); }
  $("save").disabled = !mix;
}

// ---- controls ---------------------------------------------------------------------------------------------------
const files = (list) => add([...list].filter((f) => /^(audio|video)\//.test(f.type) || /\.(mp3|m4a|aac|flac|wav|ogg|opus|aiff?|mp4)$/i.test(f.name)).map((f) => ({ file: f, name: f.name.replace(/\.[^.]+$/, "") })));
$("open").onclick = $("more").onclick = () => $("file").click();
$("file").onchange = (e) => { files(e.target.files); e.target.value = ""; };
$("demo").onclick = () => add(DEMO.map((d, k) => ({ demo: k, name: d.name })));
$("play").onclick = () => (playing ? (stop(), draw()) : play());
$("sort").onclick = () => { stop(); sort(); };
$("length").onchange = () => { if (!busy) plan(); };
$("save").onclick = save;
$("over").onclick = (e) => { if (!mix) return; const r = $("over").getBoundingClientRect(), t = ((e.clientX - r.left) / r.width) * mix.total; if (playing) play(t); else { at = t; draw(); } };
$("over").onkeydown = (e) => { const d = { ArrowRight: 5, ArrowLeft: -5, PageUp: 30, PageDown: -30 }[e.key]; if (!d || !mix) return; e.preventDefault(); const t = Math.min(mix.total, Math.max(0, at + d)); if (playing) play(t); else { at = t; draw(); } };
addEventListener("keydown", (e) => { if (e.code === "Space" && mix && !e.target.closest("button,select,input,a")) { e.preventDefault(); $("play").click(); } });
let depth = 0;
addEventListener("dragenter", (e) => { e.preventDefault(); if (e.dataTransfer?.types.includes("Files")) { depth++; document.body.classList.add("over"); } });
addEventListener("dragleave", () => { depth = Math.max(0, depth - 1); if (!depth) document.body.classList.remove("over"); });
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => { e.preventDefault(); depth = 0; document.body.classList.remove("over"); if (e.dataTransfer.files.length) files(e.dataTransfer.files); });
addEventListener("resize", draw); addEventListener("scroll", () => requestAnimationFrame(draw), { passive: true });
hero(0);
