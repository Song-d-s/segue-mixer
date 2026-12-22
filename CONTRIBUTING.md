# Contributing to Segue

Thanks for helping! You don't need to know much about music or audio code. The quickest way in is a new transition style: four short lines, and you can hear the result right away.

## Set up

You need [Node.js](https://nodejs.org) 20 or newer. There is nothing to install, Segue has no dependencies.

```bash
git clone https://github.com/<your-name>/segue-mixer
cd segue-mixer
npm start
```

Open http://localhost:4173 and press **Try it with four demo songs**. After a change, reload the page. The command line tool also needs [ffmpeg](https://ffmpeg.org); the page and the tests don't.

## Add a transition style

A style says how loud bass, mids and highs of both songs are at every moment of the transition.

1. In `src/plan.js`, give it a name in `STYLES`, for example `stairs: "Stairs",`.
2. In the same file, add `"stairs"` to `BEAT_STYLES` (songs with matching beats), to `FREE_STYLES` (songs without), or to both.
3. In `src/render.js`, add its volume curves to `CURVES`:

   ```js
   stairs: {
     A: (u) => [down(u, 0.48, 0.52), down(u, 0.23, 0.27), down(u, 0.73, 0.77)],
     B: (u) => [up(u, 0.48, 0.52), up(u, 0.23, 0.27), up(u, 0.73, 0.77)],
   },
   ```

   `A` is the old song, `B` the new one. `u` runs from 0 (start of the transition) to 1 (end). Each list is `[bass, mids, highs]`, from 0 (silent) to 1 (full). `down(u, 0.48, 0.52)` fades out between 48 % and 52 %, `up` fades in.
4. Reload the page, load the demo songs, choose your style at a transition and press **Hear it**. The drawing shows your curves.
5. Run `npm test`. It renders every style and checks for clipping, silence and clicks.

Two things that usually sound good: never let both basslines play at full volume, and change the bass at 25, 50 or 75 %, where a bar begins.

Your style can be picked by hand from now on. Segue picks it by itself only if you add a rule to `chooseStyle` in `src/plan.js`. That is optional.

## Where things are

| File | |
| --- | --- |
| `src/analyze.js` | listens: tempo, beats, key, voice, chorus, drops |
| `src/plan.js` | decides: where to leave, where to enter, which loop, which style, which order |
| `src/render.js` | makes the sound |
| `src/synth.js` | makes the demo songs, also used by the tests |
| `src/app.js`, `index.html`, `style.css` | the page |
| `cli.js` | the command line |
| `test/mix.test.js` | tests |

## Pull requests

- Small ones are easiest to review: one idea each.
- `npm test` must pass (about 20 seconds).
- Please don't add dependencies or a build step.
- Never add music files, not even short clips. Use the synthetic songs.
- Nothing may be uploaded: all sound stays on the user's computer.
- AI tools are fine. Say so in the pull request, and only send what you have tried and understood.

To take an issue, leave a comment so nobody does the same work twice. Stuck? Ask there. Unfinished pull requests are welcome too.
