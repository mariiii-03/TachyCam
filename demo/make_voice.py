"""Generate the narration (edge-tts neural voice) and sentence captions for each scene."""
import asyncio, json, subprocess, sys, time
import edge_tts
cfg = json.load(open("narration.json"))
async def one(s):
    c = edge_tts.Communicate(s["text"], cfg["voice"], rate=cfg["rate"])
    sub = edge_tts.SubMaker(); audio = bytearray()
    async for ch in c.stream():
        if ch["type"] == "audio": audio += ch["data"]
        elif ch["type"] in ("WordBoundary", "SentenceBoundary"): sub.feed(ch)
    open(f"build/voice/{s['id']}.mp3", "wb").write(audio)
    open(f"build/voice/{s['id']}.srt", "w").write(sub.get_srt())
for s in cfg["scenes"]:
    if len(sys.argv) > 1 and s["id"] not in sys.argv[1:]: continue
    for attempt in range(5):
        try: asyncio.run(one(s)); break
        except Exception as e: print(s["id"], "retry", attempt, type(e).__name__); time.sleep(3 + 3 * attempt)
    else: sys.exit(f"voice failed for {s['id']}")
    d = float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","csv=p=0",f"build/voice/{s['id']}.mp3"]))
    print(f"{s['id']:12s} {d:6.2f}s", flush=True)
