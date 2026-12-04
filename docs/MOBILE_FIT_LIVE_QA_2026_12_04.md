# Mobile Fit and live navigation — 2026-12-04

## Candidate

- Version 0.3.62, build `b88f68d9ff69abb4`.
- Source head before documentation/archive: `96e60569b49f580bb3571946abc6aea992b9e639`.
- Changed behavior: repeated ticks with unchanged geometry cannot extend Fit; pending camera work
  participates in progress. The MTP Worker requests readback-friendly backing at context creation.
- Canvas dimensions, DPR, periods, styles, sampling, bitmap ownership and protocol are unchanged.

## Reproduction and controls

The physical Xiaomi M2101K6G, Android 13 / Chrome 157 reproduced the production 0.3.61 failure on a
live, visibly confirmed page: one Fit with 5226 real VTBR 4h candles left the Fit status frozen and
produced 610 EGL sync errors within approximately ten seconds. A new Chrome process with the native
cache path and 5876 real candles ran for 94.65 seconds with 39 live updates and no EGL errors, but
pan input had pauses of approximately 1.37 seconds. Counts differ because actual history expanded;
this comparison does not isolate a particular driver allocation or measure GPU memory.

After restarting Chrome, its native Paint Preview initially obscured the live page. A temporary DOM
marker had to be visible on a physical screenshot before accepting any rendering measurement. No
cache, application data, keys, drawings or user tabs were cleared.

## Physical candidate

- Actual viewport 392 × 783 CSS pixels, DPR 2.75; exact candidate build verified.
- 10,594 real cached VTBR candles were replayed in a separate origin/tab. No token or quote array
  was written to logs/files or sent over HTTP; external requests from the test origin were blocked.
- The 95.5-second stress test repeated the exact cached tail candle 1164 times. Timing was synthetic
  (approximately 12.2 Hz); these are not claimed as live market ticks.
- One Fit completed and its status disappeared. A physical ADB pan changed right offset from zero to
  4654.986 and the selected camera survived subsequent updates. All 10,594 candles remained.
- 4168 animation frames, maximum observed gap 200 ms; no new EGL errors. These measurements do not
  establish a universal frame-rate guarantee.
- Physical screenshots before/after pan and CDP captures were viewed: candles and MTP remained
  visible without a missing middle region.
- A separate runtime probe confirmed the actual MTP Worker context has
  `getContextAttributes().willReadFrequently === true`; its idle surface is released to 0 × 0.
- A two-finger gesture changed spacing from 0.026241 to 0.035317 and the selected camera survived
  250 subsequent updates over 20 seconds; the physical image remained complete and EGL errors stayed
  at zero.
- The owned tab was closed, leaving all nine user tabs. Production state before/after was equal.
- The first candidate attempt was interrupted by a phone call before measurement and is excluded.

## Automated and isolated browser checks

- `pnpm check`: 3610 passed, four skipped, zero failures; `pnpm spec:validate`: 155 passed.
- Independent source review passed for Fit lifecycle, readiness wiring and Worker context creation.
- Mobile OHLC/Fit checks: 22 passed across both engines; desktop checks: ten passed.
- Heavy MTP case: 24,060 real BTCUSDT candles, 151 periods, preserved custom style; Fit, native pan,
  pinch and live market updates passed. Screen/canvas A/B checks: 18 passed.
- Headless SDK backing ratios were 1 while the emulated window DPR was 2; Worker ratios matched the
  actual SDK backing. This does not claim physical DPR coverage from emulation.
- An initial visual interpretation reported missing central pixels. Raw PNG analysis and a fresh
  independent visual review of the same four PNGs disproved it; the false blocker was retracted.

## Limits and evidence

`willReadFrequently` is a browser hint for an existing readback, not a guarantee of CPU-only drawing
or immunity to GPU faults. See
[Chrome Canvas2D documentation](https://developer.chrome.com/blog/canvas2d#will-read-frequently).
The final chart still uses Chrome's compositor. The test did not identify a driver-level root cause
or measure VRAM, and it does not establish exact pixel equivalence across all GPU/CPU backends.

Local evidence is kept outside Git under `.browser-artifacts/mobile-fit-pan-0362/`:
`phone/manifest.json`, `phone/candidate/report.json`, `phone/candidate-zoom/worker-context.json`,
`local-ui/manifest.json`, `local-ui/fresh-png-review.json`, `local-ui/ab-canvas-report.json` and
`check-final.log`.
