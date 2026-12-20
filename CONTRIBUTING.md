# Contributing to Sheen

Thanks for helping. Sheen masters other people's music. Changes that keep the result honest (measured loudness, no clipping, the original always one click away) are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm: Sheen uses only what comes with Node. It needs ffmpeg on the same computer to read, master and write audio.

```bash
npm run dev     # the app at http://localhost:8080
npm test        # run the tests (they make short test tones with ffmpeg)
node scripts/make-demo.mjs    # remake the demo song and its masters after changing the chain
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the app, its API, uploads, playback and downloads. |
| `src/analysis.js` | Measures a mix's tone in ten bands and plans the EQ for each style. |
| `src/audio.js` | Reads, measures and writes audio with ffmpeg. |
| `src/master.js` | The mastering chain: EQ, compression, loudness and the limiter. |
| `src/store.js` | Tracks, masters and settings, kept in the data folder. |
| `site/app/` | The app: upload, compare styles, download. Also the demo. |
| `site/demo/` | The demo song and its masters, made by `scripts/make-demo.mjs`. |
| `src/worker.js` | Works through uploads one at a time: measure, then master each style. |
| `test/` | Tests using Node's built-in test runner and ffmpeg. |

## Guidelines

- **Measure, don't guess.** Every master is measured after it's made, and the numbers shown are the measured ones.
- **No clipping.** Masters stay at or under the true-peak ceiling. A change to the chain needs a test that checks it.
- **No dependencies.** The server uses only Node, plus ffmpeg for audio; the pages use only the browser.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
