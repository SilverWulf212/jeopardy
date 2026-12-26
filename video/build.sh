#!/usr/bin/env bash
# Rebuild the 30s how-to-play film and publish web assets (mp4, poster, WebVTT).
# Usage: ./build.sh            (render fresh)
#        ./build.sh --reuse    (reuse video/renders/master.mp4)
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(cd .. && pwd)"
OUT="$ROOT/web/public/media"
mkdir -p "$OUT" renders

if [[ "${1:-}" != "--reuse" ]]; then
  PY="${PYTHON:-python3}"
  if [[ -x /root/.venvs/kokoro/bin/python ]]; then PY=/root/.venvs/kokoro/bin/python; fi
  "$PY" build-audio.py
  npx hyperframes check
  npx hyperframes render -q looks -w 2 --video-frame-format png -o renders/master.mp4
fi

# Web-ready H.264 High / yuv420p / 30fps + AAC, faststart for progressive playback.
# CRF 29 @ preset slow lands ~2.0 MB for 30s at 1080p with text still crisp.
ffmpeg -v error -y -i renders/master.mp4 \
  -c:v libx264 -profile:v high -level 4.0 -preset slow -crf 29 -pix_fmt yuv420p -r 30 \
  -c:a aac -b:a 128k -ar 48000 -ac 2 -movflags +faststart \
  "$OUT/how-to-play.mp4"

# Poster frame (title card).
ffmpeg -v error -y -ss 1.5 -i "$OUT/how-to-play.mp4" -frames:v 1 -q:v 3 "$OUT/how-to-play-poster.jpg"

node build-vtt.mjs "$OUT/how-to-play.vtt"

echo "--- probe ---"
ffprobe -v error -show_entries stream=codec_name,profile,width,height,r_frame_rate,pix_fmt:format=duration,size -of default=nw=1 "$OUT/how-to-play.mp4"
ls -lh "$OUT"/how-to-play.*
