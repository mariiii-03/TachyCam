# Demo video
`tachycam_demo.mp4` (3:19, 1920×1080) and `tachycam_demo.srt` (captions).

- App scenes show the real frontend and API (`make api`) analysing the three built-in **synthetic** sample clips.
  No real person or child appears in the video.
- Evaluation numbers come from `results/synthetic/results.md`; the terminal scene shows real `make synthetic` output.
- Narration: AI voice (Microsoft Edge neural TTS, voice `en-US-AndrewMultilingualNeural`, via `edge-tts`).

Rebuild (needs the API running on :8000, `pip install edge-tts`, and `make e2e` once for Playwright):
```bash
python make_voice.py      # narration.json -> build/voice/*.mp3 + *.srt
node record.mjs           # scenes.html + live app -> build/video/*.mp4
./assemble.sh             # -> tachycam_demo.mp4 + tachycam_demo.srt
```
