#!/usr/bin/env bash
# Fetch all models for the Jeopardy voice sidecar into MODEL_DIR.
#
# Layout produced:
#   $MODEL_DIR/kokoro-v1.0.onnx
#   $MODEL_DIR/voices-v1.0.bin
#   $MODEL_DIR/parakeet/encoder.int8.onnx
#   $MODEL_DIR/parakeet/decoder.int8.onnx
#   $MODEL_DIR/parakeet/joiner.int8.onnx
#   $MODEL_DIR/parakeet/tokens.txt
#
# Env:
#   MODEL_DIR       target directory (default: /models)
#   KOKORO_ONNX_SRC optional local path to an existing kokoro-v1.0.onnx (copied instead of downloaded)
#   VOICES_BIN_SRC  optional local path to an existing voices-v1.0.bin (copied instead of downloaded)
#   FORCE=1         re-download even if files already exist
set -euo pipefail

MODEL_DIR="${MODEL_DIR:-/models}"
FORCE="${FORCE:-0}"

PARAKEET_BASE="${PARAKEET_BASE:-https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/main}"
KOKORO_BASE="${KOKORO_BASE:-https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0}"

mkdir -p "$MODEL_DIR/parakeet"

fetch() {
  local url="$1" dest="$2" label="$3"
  if [[ -s "$dest" && "$FORCE" != "1" ]]; then
    echo "[skip] $label already present: $dest"
    return 0
  fi
  echo "[get ] $label"
  echo "       $url"
  echo "       -> $dest"
  local tmp="${dest}.part"
  curl -fL --retry 3 --retry-delay 2 -o "$tmp" "$url"
  mv -f "$tmp" "$dest"
  echo "[ ok ] $label ($(du -h "$dest" | cut -f1))"
}

place() {
  local src="$1" dest="$2" label="$3"
  if [[ -s "$dest" && "$FORCE" != "1" ]]; then
    echo "[skip] $label already present: $dest"
    return 0
  fi
  if [[ -n "$src" && -f "$src" ]]; then
    echo "[copy] $label <- $src"
    cp -f "$src" "${dest}.part"
    mv -f "${dest}.part" "$dest"
    echo "[ ok ] $label ($(du -h "$dest" | cut -f1))"
  else
    fetch "$4" "$dest" "$label"
  fi
}

echo "==> MODEL_DIR=$MODEL_DIR"
echo "==> Kokoro TTS (onnx + voices)"
place "${KOKORO_ONNX_SRC:-}" "$MODEL_DIR/kokoro-v1.0.onnx" "kokoro-v1.0.onnx" "$KOKORO_BASE/kokoro-v1.0.onnx"
place "${VOICES_BIN_SRC:-}" "$MODEL_DIR/voices-v1.0.bin" "voices-v1.0.bin" "$KOKORO_BASE/voices-v1.0.bin"

echo "==> Parakeet TDT 0.6B v3 int8 (sherpa-onnx)"
for f in encoder.int8.onnx decoder.int8.onnx joiner.int8.onnx tokens.txt; do
  fetch "$PARAKEET_BASE/$f" "$MODEL_DIR/parakeet/$f" "parakeet/$f"
done

echo "==> Done. Model files:"
find "$MODEL_DIR" -maxdepth 2 -type f -printf '%10s  %p\n' | sort -k2
