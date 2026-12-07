# Security

Hearloom is a static site. All computation happens in the visitor's browser; there is no server, no account, no storage and no analytics.

## Threat model

| Asset / entry point | Threat | Mitigation |
|---|---|---|
| Share links (`#/tool/id?…`) | Crafted values that inject markup, pollute prototypes or ask for huge computations | One `validate` per tool: numbers must match a strict numeric pattern and lie inside bounds, selects must be listed options, text is length-capped, audiograms follow a strict grammar (≤ 600 chars, audiometric frequencies only, −10…120 dB). Unknown keys are dropped; params are read into a null-prototype object; the hash is capped at 4,000 chars |
| Free-text inputs (activity logs, trial data) | Script injection, absurd totals | Line-by-line parsing with per-field bounds, ≤ 40–60 lines; impossible days (> 24 h) and weeks (> 168 h) are rejected; all text is written with `textContent` or escaped in SVG |
| Uploaded WAV files | Malformed headers, lying chunk lengths, enormous files, decompression-style DoS | Size checked before reading (≤ 20 MB); every chunk length bounds-checked; only PCM 8/16/24/32 or float32; sample rate 8–96 kHz; ≤ 30 s analysed; non-finite samples zeroed. The file never leaves the browser and is never put in a URL |
| Heavy computation | A tab freezing or running forever | Tools run in a Web Worker; the page kills the worker after 20 s. All loops have fixed caps; the worst valid input (30 s at 96 kHz through C-weighting) takes about 4 s |
| Exports | CSV formula injection when opened in a spreadsheet | Cells starting with `=`, `+`, `-`, `@`, tab or CR (other than numbers) are prefixed with `'`; quotes are escaped |
| Third-party code | Supply chain, tracking, CDN compromise | No CDN: three.js and fonts are bundled and self-hosted. CSP `default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'`, no `unsafe-inline` or `unsafe-eval`, `base-uri 'none'`, `form-action 'none'`, `object-src 'none'`. The browser tests fail on any external request |
| Audio output | Loud surprise sounds | Clips are normalised below full scale with a 0.8 gain; test tones are capped at half scale with 20 ms ramps; the UI asks for a comfortable volume first |
| Medical misuse | Someone treating an estimate as a diagnosis | Every result lists its limits; tones are labelled uncalibrated; protector data are labelled illustrative; referral flags point to clinicians |

## What was tested

Before release every tool was run with the largest valid input and with hostile values: markup in every text field, `__proto__`/`constructor` keys, `NaN`, `Infinity`, `1e400`, hex and over-long numbers in URLs, malformed and truncated WAV files with lying chunk sizes, 24-hour-plus logs and 168-hour-plus weeks. These cases are in `tests/` and `e2e/behaviour.spec.ts`.

## Reporting a problem

Please open a private security advisory on GitHub (Security → Report a vulnerability) or email reihaneh26686@gmail.com with steps to reproduce. I aim to reply within a week.
