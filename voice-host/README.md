# Jeopardy Voice Sidecar

CPU-only voice host for the self-hosted Jeopardy app:

- **STT** — NVIDIA Parakeet TDT 0.6B v3 (int8 ONNX) via `sherpa-onnx`
- **TTS** — Kokoro v1.0 (ONNX, 54 voices, 24 kHz) via `kokoro-onnx`
- **API** — FastAPI + single-worker uvicorn on port `8081`
- **Audio decode** — `ffmpeg` converts any uploaded audio (webm/ogg/wav/mp3…) to 16 kHz mono PCM

One worker, one process. Each model has an `asyncio.Lock` so concurrent requests queue
instead of loading duplicate copies. TTS responses are cached in memory (LRU, 200 entries).

## Model layout

`MODEL_DIR` (default `/models`) must contain:

```
$MODEL_DIR/
├── kokoro-v1.0.onnx        (~326 MB)
├── voices-v1.0.bin         (~28 MB)
└── parakeet/
    ├── encoder.int8.onnx   (~653 MB)
    ├── decoder.int8.onnx   (~12 MB)
    ├── joiner.int8.onnx    (~6 MB)
    └── tokens.txt          (~94 KB)
```

## Fetch models

```bash
./fetch-models.sh                                  # downloads into /models
MODEL_DIR=/srv/voice-models ./fetch-models.sh      # custom location
KOKORO_ONNX_SRC=/path/kokoro-v1.0.onnx \
VOICES_BIN_SRC=/path/voices-v1.0.bin \
MODEL_DIR=/srv/voice-models ./fetch-models.sh      # reuse local Kokoro files, download Parakeet
FORCE=1 ./fetch-models.sh                          # re-download everything
```

Sources:

- Kokoro: `github.com/thewh1teagle/kokoro-onnx` release `model-files-v1.0`
- Parakeet: HuggingFace `csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8`

Existing non-empty files are skipped unless `FORCE=1`.

## Run with Docker

```bash
docker build -t jeopardy-voice-host voice-host/
docker run -d --name voice-host \
  -p 127.0.0.1:8081:8081 \
  -v /path/to/models:/models:ro \
  jeopardy-voice-host
```

## Docker Compose

The repo's root `docker-compose.yml` runs this service as `voice` (internal only; the app proxies `/api/voice/*` to it). Put the model files in `voice-host/models/` (gitignored) and start it with `docker compose up -d --build app voice`.

```yaml
  voice:
    build: ./voice-host
    restart: unless-stopped
    environment:
      MODEL_DIR: /models
      NUM_THREADS: "8"
    volumes:
      - ./models:/models:ro
    ports:
      - "127.0.0.1:8081:8081"
```

## Run without Docker

Requires `ffmpeg` on PATH and Python 3.12+.

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
MODEL_DIR=/path/to/models uvicorn server:app --host 0.0.0.0 --port 8081 --workers 1
# or: MODEL_DIR=/path/to/models python server.py
```

Models load once in a background thread at boot (STT first, then TTS). `/health` returns
`503` with `ok:false` until both are loaded; `POST /stt` and `POST /tts` return `503`
while their model is still loading.

## API

### `GET /health`

`200` when both models are loaded, `503` otherwise.

```json
{
  "ok": true,
  "stt": true,
  "tts": true,
  "voices": ["af_alloy", "...", "zm_yunjian"],
  "default_voice": "am_michael",
  "num_threads": 8,
  "model_dir": "/models",
  "load_ms": {"stt": 7192.0, "tts": 4291.0}
}
```

If a model failed to load, `stt_error` / `tts_error` are included.

### `POST /stt`

Raw audio bytes as the request body; set `Content-Type` (`audio/webm`, `audio/wav`,
`audio/ogg`, `audio/mpeg`, `audio/mp4`, `audio/flac`, …). Max 25 MB.

```bash
curl -sS -X POST http://127.0.0.1:8081/stt \
  -H 'Content-Type: audio/webm' --data-binary @clip.webm
# {"text":"This state in the Pacific Northwest was named for the first president.","duration_s":4.224,"ms":474.4}
```

### `POST /tts`

JSON body: `{"text": "...", "voice": "am_michael", "speed": 1.0}` (`voice` and `speed`
optional; speed 0.5–2.0; text max 800 chars, non-empty). Returns `audio/wav` — 24 kHz,
mono, PCM16.

```bash
curl -sS -X POST http://127.0.0.1:8081/tts \
  -H 'Content-Type: application/json' \
  -d '{"text":"This state in the Pacific Northwest was named for the first president."}' \
  -o clue.wav
```

Cache key is `(text, voice, speed)`; responses include `X-Cache: hit|miss` and
`X-Audio-Duration` on misses.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `MODEL_DIR` | `/models` | Model directory layout above |
| `NUM_THREADS` | `min(8, cpu_count)` | ONNX Runtime threads (STT + TTS) |
| `FFMPEG_BIN` | `ffmpeg` | ffmpeg executable |
| `DEFAULT_TTS_VOICE` | `am_michael` | Voice used when request omits `voice` |
| `MAX_TTS_CHARS` | `800` | Max TTS input length |
| `MAX_STT_BYTES` | `26214400` | Max uploaded audio size (25 MB) |
| `TTS_CACHE_SIZE` | `200` | Max cached TTS WAVs |
| `LOG_LEVEL` | `INFO` | Python log level |

## Verified benchmark (betawulf, 2026-12-26)

Xeon E5-2620 v3 (24 threads, 8 used), no GPU, Docker `python:3.12-slim`, CPU only.
Deps pinned in `requirements.txt`: `fastapi 0.128.0`, `uvicorn 0.40.0`, `numpy 2.4.3`,
`soundfile 0.13.1`, `kokoro-onnx 0.7.0` (onnxruntime 1.32.0), `sherpa-onnx 2.0.4`.

| Metric | Result |
|---|---|
| Model load (STT / TTS) | 7.19 s / 4.29 s (once, background at boot) |
| STT, 4.22 s Kokoro clue clip (wav) | 0.76 s end-to-end (0.21 s decode + 0.55 s infer) |
| STT, same clip as Opus webm | 0.48 s end-to-end, exact transcript |
| STT, 3.07 s repo `v1.wav` | 0.59 s end-to-end, exact transcript |
| TTS, 14-word clue sentence (cold) | 1.90 s synth / 2.47 s first request incl. espeak init |
| TTS, same sentence (cache hit) | 0.005 s |
| Peak RSS (`VmHWM`) | 1.34 GiB (docker stats ~1.99 GiB incl. page cache) |

Thresholds: STT ≤ 2.5 s on ~4 s clip, TTS ≤ 4 s on ~15-word sentence, RSS ≤ 3 GB → **PASS**.
