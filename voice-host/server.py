#!/usr/bin/env python3
"""CPU voice sidecar for Jeopardy: Parakeet STT (sherpa-onnx) + Kokoro TTS (kokoro-onnx).

Single-worker FastAPI service. Models load once in a background thread at boot;
each model is guarded by an asyncio.Lock so parallel requests queue instead of
blowing RAM. Inference runs in a worker thread to keep /health responsive.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import subprocess
import tempfile
import threading
import time
import wave
from collections import OrderedDict
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

import numpy as np
import soundfile as sf
import sherpa_onnx
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from kokoro_onnx import Kokoro
from pydantic import BaseModel

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s %(message)s",
)
log = logging.getLogger("voice-host")

MODEL_DIR = Path(os.getenv("MODEL_DIR", "/models"))
KOKORO_MODEL = MODEL_DIR / "kokoro-v1.0.onnx"
KOKORO_VOICES = MODEL_DIR / "voices-v1.0.bin"
PARAKEET_DIR = MODEL_DIR / "parakeet"
PARAKEET_ENCODER = PARAKEET_DIR / "encoder.int8.onnx"
PARAKEET_DECODER = PARAKEET_DIR / "decoder.int8.onnx"
PARAKEET_JOINER = PARAKEET_DIR / "joiner.int8.onnx"
PARAKEET_TOKENS = PARAKEET_DIR / "tokens.txt"

NUM_THREADS = int(os.getenv("NUM_THREADS", str(min(8, os.cpu_count() or 4))))
FFMPEG_BIN = os.getenv("FFMPEG_BIN", "ffmpeg")
DEFAULT_VOICE = os.getenv("DEFAULT_TTS_VOICE", "am_michael")
MAX_TTS_CHARS = int(os.getenv("MAX_TTS_CHARS", "800"))
MAX_STT_BYTES = int(os.getenv("MAX_STT_BYTES", str(3 * 1024 * 1024)))
MAX_STT_DURATION_S = float(os.getenv("MAX_STT_DURATION_S", "60"))
TTS_CACHE_SIZE = int(os.getenv("TTS_CACHE_SIZE", "200"))
TTS_CACHE_MAX_BYTES = int(os.getenv("TTS_CACHE_MAX_BYTES", str(64 * 1024 * 1024)))
STT_SAMPLE_RATE = 16000

# audio content-type -> temp file suffix hint for ffmpeg
SUFFIX_BY_TYPE = {
    "audio/webm": ".webm",
    "video/webm": ".webm",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/wave": ".wav",
    "audio/vnd.wave": ".wav",
    "audio/ogg": ".ogg",
    "application/ogg": ".ogg",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/mp4": ".m4a",
    "audio/m4a": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/aac": ".aac",
    "audio/flac": ".flac",
    "audio/x-flac": ".flac",
}

_state_lock = threading.Lock()
_tts: Optional[Kokoro] = None
_stt: Optional[sherpa_onnx.OfflineRecognizer] = None
_tts_error: Optional[str] = None
_stt_error: Optional[str] = None
_load_ms: dict[str, float] = {}

_tts_lock: Optional[asyncio.Lock] = None
_stt_lock: Optional[asyncio.Lock] = None
_tts_cache: "OrderedDict[tuple[str, str, float], bytes]" = OrderedDict()
_tts_cache_bytes = 0


def _load_tts() -> None:
    global _tts, _tts_error
    t0 = time.perf_counter()
    try:
        for p in (KOKORO_MODEL, KOKORO_VOICES):
            if not p.is_file():
                raise FileNotFoundError(f"missing Kokoro model file: {p}")
        model = Kokoro(str(KOKORO_MODEL), str(KOKORO_VOICES))
        voices = model.get_voices()
        if not voices:
            raise RuntimeError("Kokoro loaded with zero voices")
        with _state_lock:
            _tts = model
            _tts_error = None
            _load_ms["tts"] = (time.perf_counter() - t0) * 1000
        log.info(
            "tts loaded in %.0f ms (%d voices, threads=%d)",
            _load_ms["tts"], len(voices), NUM_THREADS,
        )
    except Exception as exc:  # noqa: BLE001
        with _state_lock:
            _tts_error = f"{type(exc).__name__}: {exc}"
        log.exception("tts load failed")


def _load_stt() -> None:
    global _stt, _stt_error
    t0 = time.perf_counter()
    try:
        for p in (PARAKEET_ENCODER, PARAKEET_DECODER, PARAKEET_JOINER, PARAKEET_TOKENS):
            if not p.is_file():
                raise FileNotFoundError(f"missing Parakeet model file: {p}")
        recognizer = sherpa_onnx.OfflineRecognizer.from_transducer(
            encoder=str(PARAKEET_ENCODER),
            decoder=str(PARAKEET_DECODER),
            joiner=str(PARAKEET_JOINER),
            tokens=str(PARAKEET_TOKENS),
            num_threads=NUM_THREADS,
            sample_rate=STT_SAMPLE_RATE,
            feature_dim=80,
            decoding_method="greedy_search",
            model_type="nemo_transducer",
        )
        with _state_lock:
            _stt = recognizer
            _stt_error = None
            _load_ms["stt"] = (time.perf_counter() - t0) * 1000
        log.info("stt loaded in %.0f ms (threads=%d)", _load_ms["stt"], NUM_THREADS)
    except Exception as exc:  # noqa: BLE001
        with _state_lock:
            _stt_error = f"{type(exc).__name__}: {exc}"
        log.exception("stt load failed")


def _load_all() -> None:
    # Load STT first (larger, slower), then TTS; independent failure states.
    _load_stt()
    _load_tts()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global _tts_lock, _stt_lock
    _tts_lock = asyncio.Lock()
    _stt_lock = asyncio.Lock()
    threading.Thread(target=_load_all, name="model-loader", daemon=True).start()
    yield


app = FastAPI(title="jeopardy-voice-host", version="1.0.0", lifespan=lifespan)


class TTSRequest(BaseModel):
    text: str
    voice: Optional[str] = None
    speed: Optional[float] = 1.0


def _models_status() -> dict:
    with _state_lock:
        tts = _tts
        stt = _stt
        tts_err = _tts_error
        stt_err = _stt_error
        load_ms = dict(_load_ms)
    voices = sorted(tts.get_voices()) if tts is not None else []
    ok = tts is not None and stt is not None
    body = {
        "ok": ok,
        "stt": stt is not None,
        "tts": tts is not None,
        "voices": voices,
        "default_voice": DEFAULT_VOICE,
    }
    if not ok:
        body["loading"] = True
    return body


@app.get("/health")
async def health() -> JSONResponse:
    body = _models_status()
    return JSONResponse(body, status_code=200 if body["ok"] else 503)


def _decode_to_wav16k(audio_bytes: bytes, suffix: str) -> np.ndarray:
    """Decode arbitrary audio bytes via ffmpeg -> 16 kHz mono float32 samples."""
    with tempfile.TemporaryDirectory(prefix="stt-") as td:
        in_path = os.path.join(td, f"input{suffix}")
        out_path = os.path.join(td, "output.wav")
        with open(in_path, "wb") as f:
            f.write(audio_bytes)
        cmd = [
            FFMPEG_BIN, "-hide_banner", "-loglevel", "error", "-y", "-nostdin",
            "-protocol_whitelist", "file,pipe",
            "-i", in_path, "-vn", "-t", str(MAX_STT_DURATION_S),
            "-ac", "1", "-ar", str(STT_SAMPLE_RATE),
            "-c:a", "pcm_s16le", out_path,
        ]
        try:
            proc = subprocess.run(
                cmd, capture_output=True, text=True, timeout=60, check=False
            )
        except subprocess.TimeoutExpired as exc:
            raise HTTPException(status_code=400, detail="ffmpeg decode timed out") from exc
        if proc.returncode != 0 or not os.path.isfile(out_path):
            err = (proc.stderr or "").strip().splitlines()[-1:] or ["unknown ffmpeg error"]
            raise HTTPException(status_code=400, detail=f"could not decode audio: {err[0]}")
        with wave.open(out_path, "rb") as wf:
            if wf.getnchannels() != 1 or wf.getsampwidth() != 2:
                raise HTTPException(status_code=500, detail="ffmpeg produced unexpected wav layout")
            raw = wf.readframes(wf.getnframes())
            rate = wf.getframerate()
        if rate != STT_SAMPLE_RATE:
            raise HTTPException(status_code=500, detail=f"unexpected wav sample rate {rate}")
    samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if samples.size == 0:
        raise HTTPException(status_code=400, detail="audio contains no samples")
    # Boost very quiet input (sherpa-onnx frontend is weak on near-silent clips).
    peak = float(np.max(np.abs(samples)))
    if 0.0 < peak < 0.2:
        samples = samples * (0.9 / peak)
    return samples


def _run_stt(samples: np.ndarray) -> str:
    recognizer = _stt
    assert recognizer is not None
    stream = recognizer.create_stream()
    stream.accept_waveform(STT_SAMPLE_RATE, samples)
    recognizer.decode_stream(stream)
    return stream.result.text.strip()


def _run_tts(text: str, voice: str, speed: float) -> tuple[np.ndarray, int]:
    model = _tts
    assert model is not None
    return model.create(text, voice=voice, speed=speed, lang="en-us")


def _wav_bytes(samples: np.ndarray, sample_rate: int) -> bytes:
    import io

    clipped = np.clip(samples, -1.0, 1.0).astype(np.float32)
    buf = io.BytesIO()
    sf.write(buf, clipped, sample_rate, format="WAV", subtype="PCM_16")
    return buf.getvalue()


@app.post("/stt")
async def stt(request: Request) -> dict:
    with _state_lock:
        ready = _stt is not None
    if not ready:
        raise HTTPException(status_code=503, detail="STT model not loaded yet")

    content_type = (request.headers.get("content-type") or "").split(";")[0].strip().lower()
    if content_type not in SUFFIX_BY_TYPE:
        raise HTTPException(status_code=400, detail="unsupported audio content type")
    try:
        declared = int(request.headers.get("content-length") or "0")
    except ValueError:
        declared = 0
    if declared > MAX_STT_BYTES:
        raise HTTPException(status_code=413, detail=f"audio body exceeds {MAX_STT_BYTES} bytes")
    body = await request.body()
    if not body:
        raise HTTPException(status_code=400, detail="empty audio body")
    if len(body) > MAX_STT_BYTES:
        raise HTTPException(status_code=413, detail=f"audio body exceeds {MAX_STT_BYTES} bytes")
    suffix = SUFFIX_BY_TYPE[content_type]

    assert _stt_lock is not None
    t0 = time.perf_counter()
    # Hold the lock across decode + inference so a burst cannot spawn parallel ffmpeg jobs.
    async with _stt_lock:
        t_decode_start = time.perf_counter()
        try:
            samples = await asyncio.to_thread(_decode_to_wav16k, body, suffix)
        except HTTPException:
            raise
        except Exception as exc:  # noqa: BLE001
            log.exception("stt decode failed")
            raise HTTPException(status_code=500, detail="decode failed") from exc
        t_decode = time.perf_counter()
        if len(samples) > int(MAX_STT_DURATION_S * STT_SAMPLE_RATE):
            raise HTTPException(status_code=413, detail="audio too long")
        t_infer_start = time.perf_counter()
        try:
            text = await asyncio.to_thread(_run_stt, samples)
        except Exception as exc:  # noqa: BLE001
            log.exception("stt inference failed")
            raise HTTPException(status_code=500, detail="stt failed") from exc
        t_infer_end = time.perf_counter()

    total_ms = (t_infer_end - t0) * 1000
    duration = len(samples) / STT_SAMPLE_RATE
    log.info(
        "stt total=%.0fms decode=%.0fms queue=%.0fms infer=%.0fms audio=%.2fs bytes=%d ctype=%s chars=%d",
        total_ms,
        (t_decode - t_decode_start) * 1000,
        (t_infer_start - t_decode) * 1000,
        (t_infer_end - t_infer_start) * 1000,
        duration,
        len(body),
        content_type or "-",
        len(text),
    )
    return {"text": text, "duration_s": round(duration, 3), "ms": round(total_ms, 1)}


@app.post("/tts")
async def tts(req: TTSRequest) -> Response:
    with _state_lock:
        model = _tts
        ready = model is not None
    if not ready:
        raise HTTPException(status_code=503, detail="TTS model not loaded yet")

    text = (req.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="text must not be empty")
    if len(text) > MAX_TTS_CHARS:
        raise HTTPException(
            status_code=400, detail=f"text too long ({len(text)} > {MAX_TTS_CHARS} chars)"
        )
    voice = (req.voice or DEFAULT_VOICE).strip()
    if voice not in model.get_voices():
        raise HTTPException(status_code=400, detail=f"unknown voice: {voice}")
    speed = float(req.speed if req.speed is not None else 1.0)
    if not (0.5 <= speed <= 2.0):
        raise HTTPException(status_code=400, detail="speed must be between 0.5 and 2.0")

    key = (text, voice, round(speed, 3))
    t0 = time.perf_counter()

    assert _tts_lock is not None
    async with _tts_lock:
        cached = _tts_cache.get(key)
        if cached is not None:
            _tts_cache.move_to_end(key)
            log.info(
                "tts total=%.0fms cache=hit chars=%d voice=%s speed=%.2f bytes=%d",
                (time.perf_counter() - t0) * 1000, len(text), voice, speed, len(cached),
            )
            return Response(
                content=cached,
                media_type="audio/wav",
                headers={"X-Cache": "hit", "Cache-Control": "no-store"},
            )

        t_synth = time.perf_counter()
        try:
            samples, sr = await asyncio.to_thread(_run_tts, text, voice, speed)
        except Exception as exc:  # noqa: BLE001
            log.exception("tts inference failed")
            raise HTTPException(status_code=500, detail=f"tts error: {exc}") from exc
        wav = _wav_bytes(samples, int(sr))
        t_end = time.perf_counter()

        global _tts_cache_bytes
        if TTS_CACHE_MAX_BYTES <= 0 or len(wav) <= TTS_CACHE_MAX_BYTES:
            old = _tts_cache.pop(key, None)
            if old is not None:
                _tts_cache_bytes -= len(old)
            _tts_cache[key] = wav
            _tts_cache_bytes += len(wav)
            while _tts_cache and (len(_tts_cache) > TTS_CACHE_SIZE or _tts_cache_bytes > TTS_CACHE_MAX_BYTES):
                _, evicted = _tts_cache.popitem(last=False)
                _tts_cache_bytes -= len(evicted)

    audio_s = len(samples) / float(sr)
    log.info(
        "tts total=%.0fms synth=%.0fms cache=miss chars=%d voice=%s speed=%.2f audio=%.2fs sr=%d bytes=%d",
        (t_end - t0) * 1000,
        (t_end - t_synth) * 1000,
        len(text),
        voice,
        speed,
        audio_s,
        sr,
        len(wav),
    )
    return Response(
        content=wav,
        media_type="audio/wav",
        headers={
            "X-Audio-Duration": f"{audio_s:.3f}",
            "X-Cache": "miss",
            "Cache-Control": "no-store",
        },
    )


@app.get("/")
async def root() -> dict:
    return {
        "service": "jeopardy-voice-host",
        "endpoints": ["GET /health", "POST /stt", "POST /tts"],
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "8081")), workers=1)
