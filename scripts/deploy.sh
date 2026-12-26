#!/usr/bin/env bash
# Deploy the current working tree to betawulf and rebuild the app + voice containers.
#   scripts/deploy.sh            sync + rebuild app + voice
#   scripts/deploy.sh app        sync + rebuild app only
# DB data (pgdata) and voice models (voice-host/models) are never touched by the sync.
set -euo pipefail
cd "$(dirname "$0")/.."

HOST="${DEPLOY_HOST:-root@100.91.96.110}"
DIR="${DEPLOY_DIR:-/home/silverwulf/jeopardy}"
SERVICES="${1:-app voice}"

echo "[deploy] rsync -> ${HOST}:${DIR}"
rsync -az \
  --exclude node_modules --exclude dist --exclude .git --exclude .env \
  --exclude test-results --exclude playwright-report \
  --exclude 'video/node_modules' --exclude 'video/renders' --exclude 'video/.hyperframes' \
  --exclude 'voice-host/models' \
  ./ "${HOST}:${DIR}/"

echo "[deploy] build + up: ${SERVICES}"
ssh "$HOST" "cd '${DIR}' && docker compose up -d --build ${SERVICES}"

echo "[deploy] waiting for health…"
ssh "$HOST" 'for i in $(seq 1 40); do
  if curl -fsS http://127.0.0.1:3001/api/health >/dev/null 2>&1; then
    echo "[deploy] api healthy"; curl -fsS http://127.0.0.1:3001/api/health; echo
    echo -n "[deploy] voice status: "; curl -fsS http://127.0.0.1:3001/api/voice/status; echo
    exit 0
  fi
  sleep 2
done; echo "[deploy] API did not become healthy"; exit 1'
