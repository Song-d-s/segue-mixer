import { LOOPS, STYLES } from "./plan.js";

export const clock = (s) => { const t = Math.max(0, Math.floor(s)), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(t % 60).padStart(2, "0"); };
export const describe = (p) => (p ? `${p.beat ? p.bars + " bars" : p.D.toFixed(0) + " s"}, ${STYLES[p.style].toLowerCase()}${p.loop !== "none" ? ", " + LOOPS[p.loop].name.toLowerCase() : ""}` : "no transition, songs follow each other");

/** Plain-text track list with start times. */
export const tracklist = (names, lay) => lay.voices.map((v, i) => `${clock(v.start)}  ${names[i]}${v.out || i < names.length - 1 ? `\n      ${describe(v.out)}` : ""}`).join("\n") + "\n";
