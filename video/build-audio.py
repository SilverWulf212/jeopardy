#!/usr/bin/env python3
"""Mix the per-scene Kokoro narration lines into one 30s voice track."""
import soundfile as sf
import numpy as np
import sys, pathlib

ROOT = pathlib.Path(__file__).resolve().parent
VO = ROOT / "assets" / "vo"
SCENES = [
    (0.00, 0.35, "v1.wav"),
    (3.70, 0.25, "v2.wav"),
    (8.20, 0.25, "v3.wav"),
    (12.00, 0.25, "v4.wav"),
    (16.80, 0.25, "v5.wav"),
    (22.05, 0.25, "v6.wav"),
    (27.45, 0.30, "v7.wav"),
]
TOTAL = 30.0
SR = 48000

def read_resampled(path):
    data, sr = sf.read(str(path), dtype="float64", always_2d=True)
    if data.shape[1] > 1:
        data = data.mean(axis=1, keepdims=True)
    if sr != SR:
        # simple linear resample (Kokoro emits 24k mono)
        n = int(round(data.shape[0] * SR / sr))
        x = np.linspace(0, data.shape[0] - 1, n)
        data = np.interp(x, np.arange(data.shape[0]), data[:, 0])[:, None]
    return data

mix = np.zeros((int(TOTAL * SR), 1), dtype=np.float64)
for start, offset, name in SCENES:
    clip = read_resampled(VO / name)
    t0 = int(round((start + offset) * SR))
    end = min(len(mix), t0 + len(clip))
    if t0 + len(clip) > len(mix):
        print(f"WARN {name} overruns 30s", file=sys.stderr)
    mix[t0:end] += clip[: end - t0]
    print(f"{name}: {start + offset:.2f}s -> {start + offset + len(clip)/SR:.2f}s")

# fade last 0.25s to silence, peak-normalize to -1.5 dBFS
fade = int(0.25 * SR)
mix[-fade:, 0] *= np.linspace(1.0, 0.0, fade)
peak = np.max(np.abs(mix)) or 1.0
mix = mix / peak * 0.84
sf.write(str(VO / "narration.wav"), np.repeat(mix, 2, axis=1), SR, subtype="PCM_16")
print("wrote", VO / "narration.wav", f"{len(mix)/SR:.2f}s peak={np.max(np.abs(mix)):.3f}")
