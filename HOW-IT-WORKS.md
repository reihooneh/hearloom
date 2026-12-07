# How Hearloom works

A walkthrough of the architecture, the ideas behind each tool, and the trade-offs. **Start with “The audiogram, in one paragraph” and then the SII section**: almost every other tool either produces an audiogram or uses one, and the SII is where hearing, noise and speech meet.

## Architecture

```
src/core/     pure maths, no DOM
  math.ts       decibels, complex numbers, normal distribution, Nelder–Mead, seeded RNG
  dsp.ts        FFT, IEC 61672 weightings, Butterworth band-pass design, biquads, STFT, Welch
  signals.ts    synthetic scenes (formant speech, babble, mower…), defensive WAV parser/writer
  schema.ts     the Tool contract, input validation, the audiogram grammar
  hearing.ts    WHO grades, audiogram rules, ISO 7029, SII, NAL-R, POGO
  exposure.ts   NIOSH/OSHA dose, LEX,8h, H.870 weekly dose, ISO 4869-2 protectors
  psycho.ts     psychometric function, ML fit, bootstrap, Hughson–Westlake, pitch bracketing
  cochlea.ts    Greenwood map, transmission-line cochlea (Thomas algorithm)
src/tools/    15 tools: params + presets + run(values) → Result
src/ui/       app shell, schema-driven tool page, charts, audio, exports, worker, three.js
tests/        Vitest unit tests against published values and reference methods
e2e/          Playwright layout and behaviour tests at 390, 820 and 1440 px
```

The key decision is the **Tool contract** (`schema.ts`). A tool declares its parameters (with bounds), presets, references and a pure `run`. The result is data, not HTML: headline, stats, charts, tables, worked steps, method, formula, limits, audio clips and `next` links to other tools. One page component renders all fifteen, so a new tool is one file plus tests, and every tool automatically gets share links, exports, presets, the methods page and the layout tests.

**Workflows** are just `next` links whose values are the tool's output: the threshold finder's measured audiogram becomes `?aud=…` on the audiogram reader. Because state lives in the URL, every intermediate step can be shared.

## Key concepts

### The audiogram, in one paragraph
An audiogram plots the softest tone a person hears at each frequency, in **dB HL** (0 = the average young normal ear at that frequency, so a flat 0 line is normal). Bigger numbers are worse and are drawn lower. O is the right ear, X the left; bone-conduction marks (< >) bypass the outer and middle ear, so a gap between air and bone means sound is being blocked on its way in (conductive loss).

### Decibels and weighting
Level is 10·log10 of power relative to 20 µPa². A-weighting mimics the ear's low sensitivity to bass at moderate levels; noise limits are set in dBA. I apply the weighting **exactly in the frequency domain** (FFT, multiply by the analytic IEC curve, inverse FFT) rather than with an IIR approximation, because the bilinear transform warps the curve near Nyquist.

## One section per tool

**Sound level meter.** Weighted signal → mean square → Leq; an exponential detector (τ = 125 ms or 1 s) gives Lmax/Lmin and the L10/L90 percentiles. Reference: IEC 61672-1.

**Octave-band analyser.** Each band is a 3rd-order Butterworth band-pass: analogue prototype poles on the unit circle, transformed by s → (s² + ω0²)/(B·s), then mapped to digital by the bilinear transform with *both edges pre-warped* so −3 dB falls exactly on the IEC edges. Wide bands near Nyquist can give real poles, which are paired separately (a bug the unit tests caught). Reference: IEC 61260-1.

**Daily noise dose.** Allowed time halves for every 3 dB (NIOSH) or 5 dB (OSHA) above the criterion; dose = Σ time/allowed. Reference: NIOSH 98-126.

**Ear protection check.** Subtract each octave's assumed protection value (mean − α·SD) from the noise, A-weight, sum energetically. EN 458 says 70–80 dBA at the ear is the sweet spot: more attenuation isolates people. Reference: ISO 4869-2.

**Safe listening budget.** Dose in Pa²·h (pressure squared × hours) adds across activities; 1.6 Pa²·h/week = 80 dBA for 40 h. Reference: ITU-T H.870.

**Threshold finder.** “Down 10 after a response, up 5 after a miss”, threshold = lowest level heard on ≥ 2 ascending presentations. Written as `hwStep(state, heard) → state`, so the same code serves the simulation and the live test. A logistic listener with false alarms lets us measure the procedure's bias and spread by repetition. Reference: Carhart & Jerger 1959; ASHA 2005.

**Psychometric fitter.** ψ(x) = γ + (1 − γ − λ)/(1 + e^(−(x−α)/β)); maximise the binomial likelihood over α and log β from a grid start with Nelder–Mead; refit simulated data sets for a 95% bootstrap interval. Fixing γ and allowing a small λ avoids the classic slope bias. Reference: Wichmann & Hill 2001.

**Tinnitus pitch match.** Bracketing on log frequency: play the ¼ and ¾ points, keep the 60% on the chosen side (the overlap forgives one wrong answer), stop under a semitone. Then an STFT notch one octave wide removes the matched pitch from a therapy sound. Reference: Okamoto et al. 2010.

**Audiogram reader.** WHO 2021 grades on the better ear's 0.5/1/2/4 kHz average; air–bone gap ≥ 15 dB → conductive or mixed; shape from low/mid/high averages; Coles' notch (≥ 10 dB dip at 3–6 kHz with ≥ 10 dB recovery); asymmetry by ≥ 15 dB at two adjacent frequencies or at 3 kHz. Reference: WHO World Report on Hearing; Coles et al. 2000; Saliba et al. 2011.

**Hearing age check.** ISO 7029: median shift α·(age − 18)², spread different above and below the median. Inverting gives a percentile per frequency; a ternary search finds the age whose median best fits.

**Speech audibility (SII).** In each octave, speech spans about 30 dB. Audibility K = (speech − disturbance + 15)/30, clipped to 0–1, where disturbance is the louder of the noise (spread upwards in frequency, plus speech masking itself) and the listener's threshold. Weight by band importance (2 kHz matters most) and add. Reference: ANSI S3.5-1997.

**NAL-R.** IG = 0.05·(H500 + H1k + H2k) + 0.31·H + k(f): about a third of the loss as gain, with a bass cut, aiming for equal loudness across speech bands. Reference: Byrne & Dillon 1986.

**Compressor designer.** Same filter bank as the analyser; per channel a power detector with separate attack and release time constants; static curve: fixed gain below the knee, gain falling by (1 − 1/CR) dB per dB above it, capped at MPO. The ratio comes from squeezing a normal 80 dB range into the residual range between threshold and estimated discomfort. Reference: Dillon, *Hearing Aids*.

**Hearing-loss simulator.** Per STFT frame and band: L_out = 100 − (100 − L)·(100 − N)/(100 − T), which puts the impaired threshold T on the normal threshold N and leaves 100 dB alone — loudness recruitment. Optional smearing averages power across neighbouring bins to mimic broadened auditory filters. Reference: Moore & Glasberg 1993; Baer & Moore 1993.

**Cochlea explorer.** Fluid in two channels coupled to a membrane: P″ = 2ρiω/(H·Z(x))·P with Z = R + iωM + K/(iω). Stiffness falls exponentially from base to apex following Greenwood's map, so the wave slows and peaks where the membrane resonates. Discretised it is a complex tridiagonal system, solved in O(n) by the Thomas algorithm. Outer-hair-cell damage is modelled as extra damping (lost amplification). Reference: Greenwood 1990; Zweig et al. 1976; Neely 1981.

## Trade-offs

- **TypeScript, no WebAssembly.** The heaviest job (a 30 s, 96 kHz upload through C-weighting) takes ~4 s in a worker; a wasm core would be faster but the browser and tests would share less code. The worker keeps the UI responsive anyway.
- **Analytic weighting vs. IIR.** Exact magnitude, zero phase — but it needs the whole clip, so it is not a streaming meter.
- **Rules, not a classifier, for audiograms.** Less “clever”, fully explainable; every flag cites its rule.
- **Linear NAL-R, not NAL-NL2.** NL2 is proprietary; NAL-R is published and still taught. Non-linearity comes from the WDRC tool instead.
- **Synthetic speech.** Formant synthesis avoids shipping copyrighted recordings and keeps the site tiny, at the cost of realism.
- **Uncalibrated live tests.** Browsers cannot know the output level; results are relative and clearly labelled.

## Five interview questions

1. **Why pre-warp both band edges, and what broke near Nyquist?** The bilinear transform compresses the frequency axis (ω_a = 2fs·tan(ω_d/2)), so un-warped edges land in the wrong place. With both pre-warped, the analogue band maps exactly. Near Nyquist the warped bandwidth exceeds 2ω0 and the band-pass poles from the real prototype pole become real; pairing them as if conjugate made a 4th section and a 3 dB error. The fix pairs real poles together.
2. **How do you know the cochlea model is right?** It is tested against independent facts: the peak lies within 1.2 mm of Greenwood's place for 0.5–8 kHz, the phase accumulates several cycles (a travelling, not standing, wave), the answer converges when the grid is doubled, and more damping lowers the peak and shifts it basally.
3. **Why run tools in a Web Worker and still validate on the main thread?** The worker keeps the page responsive and can be killed after 20 s. Validation in the page gives instant feedback; validation in the worker means nothing reaches a tool without passing the schema, even if the page code changes.
4. **What does the SII miss?** It predicts audibility, not understanding: it has no model of cochlear distortion, temporal processing or cognition, which is why two people with the same SII can do very differently in noise.
5. **How is the Hughson–Westlake procedure biased?** It only moves in 5 dB steps and needs two ascending hits, so it lands on the step at or just above the true 50% point; false alarms pull it down. The Monte Carlo table measures both effects for any listener you describe.

## Three extension ideas

1. **Digits-in-noise screening**: synthesised digits, an adaptive 1-up-1-down SNR track and the psychometric fitter — a real-world remote screening test.
2. **AudioWorklet compressor**: the WDRC as a real-time microphone effect, sharing the same channel design code.
3. **Masking assistant**: add the plateau method so the threshold finder can decide when the non-test ear must be masked, with cross-hearing simulated.
