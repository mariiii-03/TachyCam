# TachyCam

A phone-camera breath counter for child pneumonia triage. Point a camera at a child's chest
for 10-60 seconds; TachyCam measures the breathing rate from chest motion, applies the WHO
IMCI fast-breathing cutoff for the child's age, and refuses to give a number when the video
is not good enough.

**Research prototype, not a medical device. Not validated on infants or sick children.**

| Phase | What | Status |
|---|---|---|
| 1 | Analysis engine: video → breathing rate → quality gate → IMCI triage | Done, tested |
| 2 | Evaluation: recording protocol, dev-only tuning, held-out metrics vs. baselines | Code done and tested on synthetic data. Real recordings still to be made |
| 3 | HTTP API for the frontend, Docker deployment | Done, tested (Docker image not yet built) |
| 4 | Frontend | Done, tested. See [docs/PHASE4_FRONTEND.md](docs/PHASE4_FRONTEND.md) |

## The problem and who has it
- Pneumonia is the largest infectious cause of death in children: about 740,000 children under
  5 died of it in 2019 (WHO).
- Where there is no doctor, community health workers (for example Pakistan's Lady Health
  Workers) decide using WHO's IMCI protocol: count the child's breaths for a full minute.
  Fast breathing means 60+/min under 2 months, 50+ at 2-12 months, 40+ at 1-5 years.
- A squirming child makes a full-minute count hard, and an error of a few breaths flips the decision.

## How it works
1. **Re-encode** with ffmpeg to constant 30 fps, 160 px wide, no audio, at most 60 s.
   Browser and phone videos often have variable frame rates, which would silently skew every rate.
2. **Optical flow** (Farnebäck) of every frame against the first frame, averaged over a 4×4 grid:
   32 candidate motion signals. No face or pose detector is needed, so torso-only video works.
3. **Band-pass** 6-90 breaths/min.
4. **Fuse** the most rhythmic cells that agree on the rate.
5. **Two independent estimates:** the spectral peak and a count of breaths in time.
6. **Quality gate.** The reading is refused with a plain-language reason when:
   - something else in the frame moves far more than the chest
   - there is no clear rhythm
   - the two estimates disagree
   - the movement is too small to tell from camera noise
   - the rate sits at the edge of the measurable range
7. **IMCI triage** on the rounded rate, so the number shown is the number classified.

Code: [video.py](tachycam/video.py), [respiration.py](tachycam/respiration.py),
[triage.py](tachycam/triage.py), [pipeline.py](tachycam/pipeline.py). Every tunable number is in
[configs/default.yaml](configs/default.yaml).

## Quick start
Needs Python 3.12+ (tested on 3.14) and `ffmpeg` on the PATH.
```bash
make install                                      # .venv with all dependencies
make test                                         # 51 tests on synthetic videos, about 1 minute
.venv/bin/python -m tachycam synth demo.mp4 --bpm 44
.venv/bin/python -m tachycam analyze demo.mp4 --age-months 14
make api                                          # API on http://127.0.0.1:8000, docs at /docs
```

## Frontend
`frontend/` is a single page (plain HTML, CSS and JavaScript modules, no build step) served by
the API. Run `make api` and open http://127.0.0.1:8000. Browser tests: `make e2e`.

- **Set-up panel:** the child's age with the IMCI band that applies, then record, upload or a
  synthetic sample clip.
- **Camera:** a full-screen viewfinder showing exactly what is recorded, a 3-second lead-in,
  and live "hold still" and "too dark" hints worked out on the phone. The hints only guide;
  they never count breaths.
- **Report:** the reading, a rate scale with the age cutoff, and the breathing trace with each
  detected breath numbered. "Replay clip" plays the video (kept only in the browser) with a
  playhead over the marks. On a refusal, a 60-second hand-count timer. Printable.
- A progress bar (age, video, result), a plain-words line under each result, and the five
  quality checks the server ran, each marked passed or failed.
- Light and dark themes. The disclaimer stays visible on every screen.
- Fonts: IBM Plex Sans and Mono, served from `frontend/fonts` (no third-party requests).

## API (for the Phase 4 frontend)
`POST /api/analyze` takes a video and an optional `age_months`, and returns the rate, the
quality verdict with reasons, the IMCI result and a breathing waveform. `GET /api/info` returns
the limits and texts the UI should show. Full contract: [docs/API.md](docs/API.md).

Uploads are written to a private temp directory and deleted when the request ends. Nothing
about the video is logged or stored. Input checks: type allowlist, 50 MB cap (checked before
and during upload), 10-60 s duration, ffmpeg timeout, two analyses at a time (503 when busy).

## Evaluation
**Task.** Breathing rate from a 30 s chest video, and the IMCI fast-breathing decision it implies.

**Reference.** Two people independently count every breath on each clip. The reference rate is
the mean of their counts, per minute.

**Data.** Adults filmed neck to waist (no faces) while breathing to a metronome at 12, 24, 36,
44 and 52/min, in normal and hard conditions. Protocol: [data/PROTOCOL.md](data/PROTOCOL.md).
Videos stay private. Only the extracted motion signals (`data/signals/*.npz`) are published.

**Split.** Subjects S1 and S2 tune the quality gate ([eval/tune.py](eval/tune.py)). Every other
subject is held out and scored once ([eval/evaluate.py](eval/evaluate.py)). The tuning script
never reads test clips.

**Metrics** (breaths/min):
- mean absolute error with a seeded bootstrap 95% CI
- bias and Bland-Altman 95% limits of agreement
- share of readings within ±2 and ±5
- sensitivity and specificity at the 40 and 50 cutoffs, with Wilson 95% CIs
- how often the app refuses, and whether the refusals catch the big errors
- error broken down by condition and by subject

**Baselines:**
- always predicting the dev-set mean
- the classic brightness + FFT method, with no optical flow
- TachyCam with its quality gate switched off

**Reproduce:**
```bash
make reproduce     # from the published data/signals: tune on dev, score held-out test -> results/real
make eval          # same, starting from your own raw videos in data/raw
make synthetic     # whole pipeline on synthetic videos: a code check, not evidence
```

**Results so far.** The real dataset has not been recorded yet, so there are no clinical
numbers. The synthetic code check ([results/synthetic/results.md](results/synthetic/results.md))
gave a reading on 75% of held-out clips, with a mean error of 0.31 breaths/min on those. The gate
refused all 8 clips whose raw estimate was off by more than 5/min, and every "child moving" clip.
Synthetic videos are cleaner than real ones, so these numbers only show that the code works.

**When the result stops being useful.** In each of these cases TachyCam either refuses or has
not been tested:
- The child or the camera moves (hand-held phone): refused by design.
- Very dim light or plain, textureless clothing gives weak motion: more refusals.
- Rates outside 6-90/min, or clips under 10 s.
- Infants, irregular newborn breathing patterns and sick children: untested.

## Who benefits, and who could be harmed
- **Benefits:** health workers get an independent second count that shows its working (the
  waveform with each breath marked). If it proves accurate, fewer fast-breathing children
  would be missed.
- **Harm from a false "not fast":** a child with pneumonia goes home without antibiotics. This
  is the most serious error.
- **Harm from a false "fast":** unneeded antibiotics (and resistance) and referral costs for the family.
- **Automation bias:** a worker may trust the number over their own eyes. The app always says to
  check danger signs and never hides a refusal.
- **Privacy:** videos of children. The API keeps nothing, and the dataset publishes no video.

## Limitations
- No infant or patient data. The planned dataset is adults imitating children's rates.
- A small dataset gives wide confidence intervals, and the gate is tuned on 2 people.
- The camera must be steady and the chest must have some visible texture.
- Synthetic tests cannot reproduce real camera noise, compression or lighting.
- The Docker image has not been built yet (no Docker on the development machine).

## With another month
- Validate on infants in a paediatric clinic, against two clinicians' video counts, with ethics approval.
- Run fully on the phone (WebAssembly/JavaScript) for offline use.
- Detect chest indrawing, the IMCI sign of severe pneumonia.
- Test usability with Lady Health Workers.

## Deploy
The [Dockerfile](Dockerfile) serves the API on port 7860 as a non-root user, which is what Hugging
Face Spaces (Docker SDK) expects.

To deploy on Spaces, create a Docker Space and push this repository. Add this front matter to the
Space's README:
```yaml
---
title: TachyCam API
sdk: docker
app_port: 7860
---
```
Environment variables:
- `TACHYCAM_CONFIG=configs/tuned.yaml`, after tuning on real data.
- `TACHYCAM_CORS_ORIGINS=<frontend origin>`, if the frontend is hosted elsewhere.

**Vercel** also works: `pyproject.toml` sets the entrypoint (`[tool.vercel]`), and the
`imageio-ffmpeg` package supplies ffmpeg, which Vercel lacks. Vercel caps request bodies at
4.5 MB, so on Vercel the upload limit is 4 MB. The app then records at about 0.95 Mbit/s so a
full 30 s recording fits. In synthetic tests, full 30 s recordings at that rate were read
correctly, while recordings of about 12 s or less were sometimes refused, so record the full
30 s. Gallery videos over 4 MB are rejected.

## Repository layout
```
tachycam/        engine (video, respiration, triage, pipeline), CLI, API, dataset + evaluation logic
configs/         default.yaml: every parameter, seed and the dev/test split
eval/            extract.py, tune.py, evaluate.py, make_synthetic_dataset.py
data/            PROTOCOL.md, labels.template.csv; raw/ is gitignored, signals/ is published
results/         synthetic/ code-check results (real results go in results/real)
tests/           engine, triage, evaluation and API tests
docs/            API.md, PHASE4_FRONTEND.md
```

## Attribution
- WHO, *Integrated Management of Childhood Illness: chart booklet* (2014): fast-breathing cutoffs.
- WHO, *Pneumonia in children* fact sheet: mortality figures.
- G. Farnebäck, "Two-frame motion estimation based on polynomial expansion", SCIA 2003, via OpenCV.
- J. M. Bland and D. G. Altman, *Lancet* 1986 (limits of agreement); E. B. Wilson, *JASA* 1927 (interval).
- Libraries: NumPy, SciPy, OpenCV, FastAPI, Uvicorn, Pydantic, PyYAML, Matplotlib, pytest, httpx2;
  FFmpeg for video decoding; Playwright for browser tests.
- Fonts: IBM Plex Sans and IBM Plex Mono by IBM, SIL Open Font License 1.1
  ([frontend/fonts/OFL.txt](frontend/fonts/OFL.txt)).
- AI assistance: the code and documents were written with help from Kiro, an AI coding assistant.
- All code was written during the hackathon period; the commit history shows the timeline.

## License
MIT, see [LICENSE](LICENSE).

## AI tools
An AI coding assistant (Kiro) helped write code and produced the demo video in `demo/` (scene scripts, recording and editing). The video narration is an AI voice (Microsoft Edge neural TTS via `edge-tts`).
