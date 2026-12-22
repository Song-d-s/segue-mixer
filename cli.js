#!/usr/bin/env node
// segue-mixer <folder or files> [-o mix.wav] [--keep-order] [--length short|balanced|long]
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { parseArgs } from "node:util";
import { analyze } from "./src/analyze.js";
import { bestOrder, planSet } from "./src/plan.js";
import { SR, layout, renderSpan } from "./src/render.js";
import { wavHeader } from "./src/dsp.js";
import { describe, tracklist } from "./src/tracklist.js";

const HELP = `Turns your own songs into one continuous mix. Needs ffmpeg.

  node cli.js <folder or files> [options]

  -o, --out <file>       output file, .wav (default: mix.wav); the track list is written next to it
      --keep-order       keep the given order (folders: by file name)
      --length <l>       transitions: short, balanced (default) or long
      --plan             only show the plan, write nothing
`;
const AUDIO = /\.(mp3|m4a|aac|flac|wav|ogg|opus|aiff?|wma)$/i;
const fail = (m) => { console.error(m); process.exit(1); };

let args;
try {
  args = parseArgs({ allowPositionals: true, options: { out: { type: "string", short: "o", default: "mix.wav" }, "keep-order": { type: "boolean" }, length: { type: "string", default: "balanced" }, plan: { type: "boolean" }, help: { type: "boolean", short: "h" } } });
} catch (e) { fail(e.message + "\n\n" + HELP); }
const { values: opt, positionals } = args;
if (opt.help || !positionals.length) { console.log(HELP); process.exit(opt.help ? 0 : 1); }
if (!["short", "balanced", "long"].includes(opt.length)) fail("--length must be short, balanced or long");
const out = path.resolve(opt.out);
if (!/\.wav$/i.test(out)) fail("The output file must end in .wav");

const files = positionals.flatMap((p) => {
  if (!fs.existsSync(p)) fail(`Not found: ${p}`);
  return fs.statSync(p).isDirectory() ? fs.readdirSync(p).filter((f) => AUDIO.test(f)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((f) => path.join(p, f)) : [p];
}).map((f) => path.resolve(f)).filter((f) => f !== out);
if (files.length < 2) fail("Need at least two songs.");

const decode = (file) => new Promise((ok, no) => {
  const ff = spawn("ffmpeg", ["-v", "error", "-i", file, "-map", "0:a:0", "-f", "f32le", "-ac", "2", "-ar", String(SR), "-"], { windowsHide: true });
  const parts = [];
  let err = "";
  ff.stdout.on("data", (d) => parts.push(d));
  ff.stderr.on("data", (d) => (err += d));
  ff.on("error", (e) => no(new Error(e.code === "ENOENT" ? "ffmpeg not found. Install it from https://ffmpeg.org and make sure it is on your PATH." : e.message)));
  ff.on("close", () => {
    const b = Buffer.concat(parts), n = Math.floor(b.length / 8), L = new Float32Array(n), R = new Float32Array(n);
    if (n < SR) return no(new Error(err.trim().split("\n")[0] || "no audio in this file"));
    for (let i = 0; i < n; i++) { L[i] = b.readFloatLE(i * 8); R[i] = b.readFloatLE(i * 8 + 4); }
    ok({ L, R, sr: SR });
  });
});

let songs = [];
for (const file of files) {
  const name = path.basename(file).replace(/\.[^.]+$/, "");
  try {
    const a = analyze(await decode(file));
    songs.push({ file, name, a });
    console.log(`${a.bpm.toFixed(1).padStart(6)} BPM  ${a.cam.label.padEnd(3)}  ${name}${a.ok ? "" : "  (too short for a transition)"}`);
  } catch (e) {
    if (/ffmpeg not found/.test(e.message)) fail(e.message);
    console.warn(`Skipped ${name}: ${e.message}`);
  }
}
if (songs.length < 2) fail("Need at least two readable songs.");
if (!opt["keep-order"]) songs = bestOrder(songs.map((s) => s.a), opt).map((i) => songs[i]);
const list = songs.map((s) => s.a), plans = planSet(list, { length: opt.length }), lay = layout(list, plans);
console.log();
songs.forEach((s, i) => { console.log(s.name); if (i < plans.length) console.log(`   ${describe(plans[i])}${plans[i] ? " · " + plans[i].why.join(" · ") : ""}`); });
if (opt.plan) process.exit();

const cache = new Map();
const pcm = async (i) => {
  if (!cache.has(i)) { if (cache.size > 2) cache.delete(cache.keys().next().value); cache.set(i, await decode(songs[i].file)); }
  return cache.get(i);
};
const fd = fs.openSync(out, "w");
let bytes = 0;
fs.writeSync(fd, new Uint8Array(wavHeader(0, SR)));
for (let t = 0; t < lay.total; t += 30) {
  const x = await renderSpan(lay, pcm, t, Math.min(lay.total, t + 30));
  fs.writeSync(fd, new Uint8Array(x.buffer)); bytes += x.byteLength;
  if (process.stdout.isTTY) process.stdout.write(`\rRendering ${Math.round((100 * t) / lay.total)} %`);
}
fs.writeSync(fd, new Uint8Array(wavHeader(bytes, SR)), 0, 44, 0);
fs.closeSync(fd);
const txt = out.replace(/\.wav$/i, ".txt");
fs.writeFileSync(txt, tracklist(songs.map((s) => s.name), lay));
console.log(`\n${out}\n${txt}`);
