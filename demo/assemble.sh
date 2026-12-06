#!/usr/bin/env bash
# Joins build/video/<scene>.mp4 + build/voice/<scene>.mp3, burns the captions, and writes tachycam_demo.mp4.
set -euo pipefail
cd "$(dirname "$0")"
FONTS="$(cd ../frontend/fonts && pwd)"
STYLE="FontName=IBM Plex Sans,FontSize=12,PrimaryColour=&H00FFFFFF,BackColour=&H99000000,BorderStyle=4,Outline=0,Shadow=0,MarginV=22,MarginL=60,MarginR=60"
mkdir -p build/scenes
SCENES=$(python3 -c "import json;print(' '.join(s['id'] for s in json.load(open('narration.json'))['scenes']))")
: > build/concat.txt
for id in $SCENES; do
  D=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "build/video/$id.mp4")
  ffmpeg -v error -y -i "build/video/$id.mp4" -i "build/voice/$id.mp3" \
    -filter_complex "[0:v]subtitles=build/voice/$id.srt:fontsdir=$FONTS:force_style='$STYLE'[v];[1:a]aresample=48000,apad,atrim=0:$D[a]" \
    -map "[v]" -map "[a]" -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -r 30 -c:a aac -b:a 192k -ar 48000 -ac 2 "build/scenes/$id.mp4"
  echo "file 'scenes/$id.mp4'" >> build/concat.txt
done
ffmpeg -v error -y -f concat -safe 0 -i build/concat.txt -c:v copy -af "loudnorm=I=-16:TP=-1.5:LRA=11" -c:a aac -b:a 192k tachycam_demo.mp4
# one caption file for the whole video, for Devpost/YouTube closed captions
python3 - "$SCENES" <<'PY'
import sys, subprocess, re
off, out, n = 0.0, [], 1
fmt = lambda t: "%02d:%02d:%02d,%03d" % (t // 3600, t % 3600 // 60, t % 60, round((t % 1) * 1000) % 1000)
def sec(s): h, m, x = s.split(":"); return int(h) * 3600 + int(m) * 60 + float(x.replace(",", "."))
for sid in sys.argv[1].split():
    for a, b, txt in re.findall(r"(\S+) --> (\S+)\n(.+?)(?:\n\n|\n*$)", open(f"build/voice/{sid}.srt").read(), re.S):
        out.append(f"{n}\n{fmt(off + sec(a))} --> {fmt(off + sec(b))}\n{txt.strip()}\n"); n += 1
    off += float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f"build/video/{sid}.mp4"]))
open("tachycam_demo.srt", "w").write("\n".join(out))
PY
ffprobe -v error -show_entries format=duration:stream=codec_name,width,height -of compact tachycam_demo.mp4
