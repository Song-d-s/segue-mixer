# Segue

**Turns your own songs into one continuous mix.** Drop in audio files; Segue finds the tempo, key, choruses and drops, puts the songs in a good order and blends them like a DJ would. Everything runs in your browser. Nothing is uploaded.

**[Open Segue](https://clean09.github.io/segue-mixer/)** · [Command line](#command-line) · [How it works](#how-it-works)

![A transition in Segue: highs, mids and bass of the old song (black) hand over to the new one (light) one after another](docs/seam.png)

No Spotify, no account, no install. Want the same idea inside Spotify? See [playlist-mixer-spotify](https://github.com/clean09/playlist-mixer-spotify).

## Use it

1. Open the page and drop in two or more songs (MP3, M4A, AAC, FLAC, WAV, OGG, Opus, AIFF, MP4), or try the built-in demo songs.
2. Press **Hear it** on any transition. Change style, length or loop if you like something else better.
3. Press **Save mix** to get one WAV file and a track list with start times.

Black and light are the two songs. Each transition is drawn in three rows (highs, mids, bass), and the edge between the tones is the real volume curve. Pink marks where a loop starts over.

## What it does

- **Beat matching** when two songs are within 8 % of each other. The new song starts at the old one's tempo, then eases back to its own over 8 bars. The pitch stays the same.
- **Eight styles:** bass swap, late bass, three-band swap, filter out, drop landing, echo cut, reverb out, plain fade.
- **Loops** made of whole phrases: 4 or 8 bars, a late loop, a build-up that gets shorter, or the old chorus over the new intro.
- **Best order:** sorts the songs so that all transitions together work as well as possible.
- **Even loudness** from song to song.

## Command line

Needs [Node.js](https://nodejs.org) 20 or newer and [ffmpeg](https://ffmpeg.org).

```bash
git clone https://github.com/clean09/segue-mixer
cd segue-mixer
node cli.js "path/to/songs" -o mix.wav
```

| Option | |
| --- | --- |
| `-o, --out <file>` | output WAV file (default: `mix.wav`) |
| `--keep-order` | keep the order (folders: by file name) |
| `--length short\|balanced\|long` | preferred transition length (default: `balanced`) |
| `--plan` | only print the plan, write nothing |
| `-h, --help` | show help and exit |

The track list is written next to the WAV file (`mix.wav` writes `mix.txt`). For a folder, Segue reads only files directly inside it, sorted naturally by name (`10` after `9`), matching `.mp3`, `.m4a`, `.aac`, `.flac`, `.wav`, `.ogg`, `.opus`, `.aif`, `.aiff`, and `.wma`.

`npm start` runs the web page locally at http://localhost:4173.

## How it works

For each pair of songs Segue scores many combinations of exit point, entry point, length and loop. Lower cost wins:

- two voices at once, a sung line cut off, or an entry in the middle of a line cost a lot
- so do two basslines at once, and keys that rub (Camelot distance)
- phrase starts, choruses and a drop that lands exactly at the end of the transition are rewarded

| File | |
| --- | --- |
| `src/analyze.js` | tempo, beats, bars, key, energy, voice, chorus, drops |
| `src/plan.js` | scoring, styles, loops, song order |
| `src/render.js` | time stretching, three-band curves, echo, reverb, final sound |
| `src/app.js`, `src/worker.js` | the page |
| `cli.js` | command line |

Plain JavaScript, no dependencies, no build step. `npm test` runs the tests on synthetic songs.

## Contribute

A new transition style is four short lines, and you can hear it right away: see [CONTRIBUTING.md](CONTRIBUTING.md). Or pick a [good first issue](https://github.com/clean09/segue-mixer/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).

## Known limits

- Voice detection is an estimate from the stereo image and harmonics, not real stem separation.
- Songs without a steady beat, or in 3/4, get short transitions without beat matching or may be counted wrong.
- Which file types work in the browser depends on the browser. The command line reads whatever ffmpeg reads.
- Saving a one-hour mix makes a WAV of about 635 MB.

Please only mix and share music you have the rights to.

## License

[MIT](LICENSE)
