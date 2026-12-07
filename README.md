# Hearloom

**An open hearing-health lab in the browser: fifteen audiology tools on one signal-processing core, from a noisy workplace to a hearing aid you can listen to.**

[![CI](https://github.com/reihooneh/hearloom/actions/workflows/ci.yml/badge.svg)](https://github.com/reihooneh/hearloom/actions/workflows/ci.yml)
[![Live demo](https://img.shields.io/badge/live-reihooneh.github.io%2Fhearloom-c4452f)](https://reihooneh.github.io/hearloom/)
![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![three.js](https://img.shields.io/badge/three.js-0.170-000000?logo=threedotjs)
![Tests](https://img.shields.io/badge/tests-91%20unit%20%2B%2060%20browser-1f7a6d)
[![MIT](https://img.shields.io/badge/license-MIT-7a2e63)](LICENSE)

**Live:** https://reihooneh.github.io/hearloom/

![Hearloom hub with the 3D cochlea](docs/hub.png)

## Why I built this

About 1.5 billion people live with some hearing loss, and most of what decides their care sits inside a few charts and formulas that patients never get to see: the audiogram, the noise dose, the Speech Intelligibility Index, the gain a hearing aid is set to. As a computer science and health student I wanted one place where each of those methods is *runnable*: you put in your own numbers, it shows every step, says where the method stops being trustworthy, and passes its result to the next tool. Then you can press play and hear the difference a hearing aid makes.

Every tool is a pure, unit-tested function over a shared core, so the same Butterworth filter bank that measures a lawnmower also splits speech into a hearing aid's channels, and the same Hughson–Westlake state machine drives both a Monte Carlo reliability study and a live test you can take with headphones.

## The tools

| Category | Tool | Problem it solves | Technique |
|---|---|---|---|
| **Measure sound** | [Sound level meter](https://reihooneh.github.io/hearloom/#/tool/slm) | How loud is a place really? Upload a WAV or use a synthetic scene | IEC 61672 A/C/Z weighting applied exactly in the frequency domain, Fast/Slow exponential detector, L10/L90, LCpeak |
| | [Octave-band analyser](https://reihooneh.github.io/hearloom/#/tool/octave) | Which pitches carry the noise? | Butterworth band-pass bank designed by low-pass→band-pass transform and pre-warped bilinear transform; Welch cross-check |
| | [Daily noise dose](https://reihooneh.github.io/hearloom/#/tool/dose) | Is today over the limit, and which job uses it up? | NIOSH (3 dB) and OSHA (5 dB) exchange-rate dose, TWA, ISO 9612 LEX,8h |
| **Protect hearing** | [Ear protection check](https://reihooneh.github.io/hearloom/#/tool/protector) | Does this plug bring this noise to a safe level without isolating you? | ISO 4869-2 octave-band method with assumed protection values, EN 458 verdict, NRR derating comparison |
| | [Safe listening budget](https://reihooneh.github.io/hearloom/#/tool/listen) | How much headphone, gym and gig time fits in a week? | WHO-ITU H.870 weekly sound dose in Pa²·h, volume cut to fit |
| **Test hearing** | [Threshold finder](https://reihooneh.github.io/hearloom/#/tool/threshold) | How does a hearing test find a threshold, and how reliable is it? | Modified Hughson–Westlake as a pure state machine; simulated psychometric listener; Monte Carlo bias and test–retest spread; live test |
| | [Psychometric curve fitter](https://reihooneh.github.io/hearloom/#/tool/psychometric) | Where is the threshold in raw trial data, and how sure are we? | Maximum-likelihood logistic with guess and lapse rates (grid + Nelder–Mead), deviance, parametric bootstrap |
| | [Tinnitus pitch match & notched sound](https://reihooneh.github.io/hearloom/#/tool/tinnitus) | What pitch is my ringing, and can I get a sound with it carved out? | Two-alternative log-frequency bracketing with octave check; STFT notch filter verified on the spectrum; live matching |
| **Understand an audiogram** | [Audiogram reader](https://reihooneh.github.io/hearloom/#/tool/classify) | How much loss, what type, what shape, any referral flags? | WHO 2021 grades, air–bone gap typing, shape rules, Coles noise-notch criteria, interaural asymmetry screens |
| | [Hearing age check](https://reihooneh.github.io/hearloom/#/tool/agenorms) | Is my hearing normal for my age? | ISO 7029 split-normal model inverted to percentiles; equivalent hearing age by ternary search |
| | [Speech audibility (SII)](https://reihooneh.github.io/hearloom/#/tool/sii) | How much of a conversation is audible in this noise, with or without an aid? | ANSI S3.5-1997 octave procedure: self-masking, upward spread of masking, level distortion, band importance |
| **Fit and simulate** | [Hearing-aid gain prescription](https://reihooneh.github.io/hearloom/#/tool/nalr) | How much gain at each pitch? | NAL-R (Byrne & Dillon 1986) against POGO and the half-gain rule, aided thresholds |
| | [Compressor designer](https://reihooneh.github.io/hearloom/#/tool/wdrc) | Soft voices audible, loud ones comfortable | Six-channel WDRC: filter bank, attack/release detectors, ratios from the residual dynamic range, ANSI S3.22-style attack measurement |
| | [Hearing-loss simulator](https://reihooneh.github.io/hearloom/#/tool/simulate) | What does this loss sound like, with and without an aid? | STFT with recruitment mapping and spectral smearing, chained after NAL-R or WDRC; play or download WAV |
| | [Cochlea explorer](https://reihooneh.github.io/hearloom/#/tool/cochlea) | Where does each pitch land in the inner ear, and what does damage do? | 1D transmission-line cochlea solved by the Thomas algorithm, Greenwood map, damage as lost amplification; 3D view |

**Workflows** (results travel through share-able URLs):
- Threshold finder → Audiogram reader → Speech audibility → NAL-R → Compressor → Simulator
- Sound level meter → Octave bands → Ear protection (and → Daily dose)
- Live tinnitus match → Notched sound → Cochlea explorer

## Architecture

```mermaid
flowchart LR
  subgraph core["src/core (pure TypeScript)"]
    math["math: dB, complex, normal, Nelder–Mead, RNG"]
    dsp["dsp: FFT, IEC weightings, Butterworth design, biquads, STFT, Welch"]
    sig["signals: scenes, formant speech, WAV parser"]
    hear["hearing: WHO grades, ISO 7029, SII, NAL-R"]
    exp["exposure: NIOSH/OSHA, H.870, ISO 4869-2"]
    psy["psycho: ψ(x), ML fit, bootstrap, Hughson–Westlake, bracketing"]
    coch["cochlea: transmission line + Thomas"]
    schema["schema: tool contract + validation"]
  end
  subgraph tools["src/tools (15 pure tools)"]
    t["run(validated inputs) → Result"]
  end
  subgraph ui["src/ui (browser)"]
    worker["Web Worker: re-validate, run, time limit"]
    page["schema-driven tool page, charts, audio, exports"]
    three["three.js cochlea"]
  end
  core --> tools --> worker --> page
  coch --> three
```

- **Core** knows nothing about the page; **tools** are pure functions `Values → Result` (headline, stats, charts, tables, worked steps, method, limits, audio, next-tool links); **UI** renders any tool from its schema and runs it in a Web Worker.
- Inputs from forms, presets and URLs all pass through one `validate` (bounds, option lists, lengths, a strict audiogram grammar) — in the page and again in the worker.

| | |
|---|---|
| ![Simulator](docs/simulator.png) | ![Audiogram reader](docs/audiogram-reader.png) |

<p align="center"><img src="docs/phone-sii.png" width="300" alt="Speech audibility on a phone"></p>

## Stack

TypeScript (strict, no framework) · esbuild · three.js 0.170 (self-hosted) · Web Audio · Web Workers · Vitest · Playwright 1.63 · fonts self-hosted from @fontsource (Bricolage Grotesque, Atkinson Hyperlegible, IBM Plex Mono) · GitHub Actions + Pages.

## Run it

```bash
npm ci
npm run build      # bundles into site/
npm run serve      # http://localhost:4173
```

## Tests

```bash
npm run typecheck
npm test           # 91 unit tests against published values and reference methods
npx playwright install chromium && npm run e2e   # 60 browser checks at 390 / 820 / 1440 px
```

Unit tests check known answers: IEC 61672 weighting tables, −3 dB band edges, a naive DFT, NIOSH 88 dBA × 4 h = 100%, OSHA 95 dBA × 4 h = 100%, H.870 80 dBA × 40 h = 1.6 Pa²·h, hand-computed NAL-R, SII ≈ 0.5 at 0 dB SNR, ISO 7029 coefficients, a brute-force grid for the psychometric fit, the cochlear peak against Greenwood's map and grid refinement. Browser tests fail on overlapping text or controls, sideways scrolling, SVG text outside or colliding inside a chart, console errors, any external request, inline code or a missing CSP.

## Security

Everything runs locally; nothing is uploaded, there are no trackers and no third-party requests. A strict CSP meta tag (`default-src 'none'`, `script-src 'self'`, no inline code), escaped output everywhere, bounded and re-validated inputs, a defensive WAV parser, a 20-second kill switch on the worker, and formula-injection-safe CSV. See [SECURITY.md](SECURITY.md).

## Not medical advice

Hearloom teaches and demonstrates methods. Its tones are not calibrated and its protector values are illustrative. Sudden hearing loss in one ear is an emergency: see a doctor the same day.

## Roadmap

- Bone-conduction and masking rules (the plateau method) in the threshold finder.
- A third-octave SII procedure and speech-in-noise (digits-in-noise) screening with synthesised digits.
- Real-ear measurement import so the compressor can be verified against NAL-R targets.
- An AudioWorklet version of the compressor for live microphone input.

## Licence

MIT © 2026 Reihaneh Rahmati. Fonts under the SIL Open Font License.
