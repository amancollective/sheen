<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/sheen-logo.svg">
    <img src="assets/brand/sheen-logo-on-light.svg" alt="Sheen" width="260">
  </picture>
</p>

<p align="center"><b>Release-ready masters in minutes.</b><br>Sheen masters your mix in four styles to the loudness you choose, lets you compare each one with the original at the same loudness, and gives you WAV and MP3 files ready for your distributor. It runs on your own computer or server, so your music stays with you.</p>

<p align="center">
  <a href="https://amancollective.github.io/sheen/app/"><b>Listen to the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#what-it-does-to-your-mix">What it does to your mix</a>
</p>

![Sheen with a made-up track, Late Bloom (mix 4). Buttons switch between the original mix and four masters: Balanced, Warm, Punchy and Open. Below them a waveform, a loudness table showing the original at -19.8 LUFS and each master at -14.0 LUFS with peaks at -1.3 dBTP, and the EQ for the Warm master.](docs/example.png)

## What it does

A finished mix waits for mastering, and the release waits with it. Sheen gets singles, demos and regular releases out quickly.

1. **Upload your mix.** WAV, AIFF or FLAC is best; MP3, M4A, AAC, OGG and Opus work too. Up to 500 MB and 20 minutes.
2. **Compare four styles.** Balanced (a safe middle ground), Warm (rounded lows, softer highs), Punchy (tighter, louder drums) and Open (air and space up top). Switch between them and the original while the song plays. With **Match loudness** on, each master plays at your mix's loudness, so you hear the difference in tone and not just more volume.
3. **Download.** A 24-bit WAV for your distributor and a 320 kbps MP3 for sharing, named after the track and style.

You can master again at another loudness, with fewer styles, or matched to a **reference track**: a released song whose sound you like.

[Listen to the demo](https://amancollective.github.io/sheen/app/). It has a short made-up song, written for the demo and mastered by Sheen.

**What it isn't.** Sheen is an automatic mastering chain: it measures your mix and sets EQ, compression and loudness from those measurements. There's no trained AI model and no person listening. It can't fix a mix (a vocal that's too quiet stays too quiet), and it doesn't do stem mastering, stereo widening or noise removal. A good mastering engineer brings judgement no tool has, and is worth it for an album.

## What it does to your mix

Sheen uses [ffmpeg](https://ffmpeg.org) for every step, in this order:

1. **Measure.** Integrated loudness and loudness range in LUFS and LU ([EBU R128](https://tech.ebu.ch/publications/r128)), true peak in dBTP, and the tone of the mix in ten octave bands, from 31.5 Hz to 16 kHz.
2. **EQ.** Each octave moves half of the way towards a typical balance for finished music (or 70% of the way towards your reference track), by no more than 4 dB (6 dB with a reference), smoothed so neighbouring octaves agree. Then the style's own shape is added, and no octave moves by more than 6 dB in all. The app shows the EQ for each master.
3. **Compression.** Gentle, slow compression that holds the mix together: a 2:1 ratio for most styles, 3:1 with a faster attack for Punchy.
4. **Loudness and limiting.** Gain to your loudness target, then a limiter that runs at four times the sample rate, so it catches peaks that fall between samples. Sheen measures the result and adjusts until the master is on target with its true peak under the ceiling.
5. **Measure again.** The numbers in the app are measured from the finished WAV.

| Loudness | Target | For |
| --- | --- | --- |
| Streaming | -14 LUFS | Most streaming services. They turn louder songs down to about this level anyway. |
| Louder | -10 LUFS | Dance, rock and other loud genres, if you want it as loud as similar releases. |
| Gentle | -16 LUFS | Quiet, dynamic music, with more room for quiet passages. |

The peak ceiling is -1.0 dBTP, which leaves room for MP3 and AAC encoding. You can choose -2.0 dBTP to be safer, or -0.5.

## Install it

You need [Node.js](https://nodejs.org) 22 or newer and [ffmpeg](https://ffmpeg.org/download.html). Sheen has no other dependencies.

**On a Mac**, with [Homebrew](https://brew.sh): `brew install node ffmpeg`. **On Windows**, install Node.js from its website and ffmpeg with `winget install ffmpeg`. **On Linux**: `sudo apt install nodejs ffmpeg` (check that `node --version` says 22 or newer).

```bash
git clone https://github.com/amancollective/sheen.git
cd sheen
npm start
```

Open [http://localhost:8080](http://localhost:8080). Without a password Sheen only answers on that computer.

**With Docker** (ffmpeg is included):

```bash
docker build -t sheen .
docker run -d -p 8080:8080 -v sheen-data:/data -e SHEEN_PASSWORD='choose-a-long-password' sheen
```

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. Your music is kept on a disk, which needs one of Render's paid plans. Sign in with the `SHEEN_PASSWORD` that Render made for you, under **Environment**. Mastering a song takes a minute or two of computer time per style, so a small server is slower.

## Settings

| Setting | What it does |
| --- | --- |
| `SHEEN_PASSWORD` | Your password. Needed on any server. Without it, Sheen only answers on the computer it runs on. |
| `SHEEN_SECRET` | Optional. Signs your sign-in cookie. Set a long random value so sign-ins survive restarts. |
| `SHEEN_DATA_DIR` | Where your mixes and masters are kept. Default `./data`. |
| `SHEEN_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

In the app, **Settings** has the loudness and peak ceiling for new uploads.

Everything is kept in the data folder: `sheen.json` (your tracks and their measurements) and `tracks/`, one folder per track with your mix, any reference track, and the masters. A four-minute song with its four masters takes about 400 MB. Back up the folder, or delete tracks you've released.

## Making changes

```bash
npm test                      # the analysis, the mastering chain (with test tones made by ffmpeg) and the server
node scripts/make-demo.mjs    # write the demo song and master it again, after changing the chain
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Want help?

Sheen is made by **Aman Dudeja**. If you'd like it set up for you or your label, or help with the business side of your music, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Sheen is released under the [GNU Affero General Public Licence v3.0](LICENSE). You can use it and change it for free. If you change it and offer it to other people as a hosted service, you must share your changes under the same licence. We chose the AGPL so a mastering tool that independent musicians rely on stays open, even when someone runs it for them as a paid service.

Your music stays yours: Sheen claims no rights to anything you upload or make with it. The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). ffmpeg is a separate program with its own licence. The song in the demo was written for it, note by note, in [scripts/make-demo.mjs](scripts/make-demo.mjs). The Sheen name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome, especially from people who release their own music. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
