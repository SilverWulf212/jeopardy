#!/usr/bin/env bash
# Wrapper: verify all seeded clues, write reports/citations, optionally edit seeds first.
# Requires a scratch Postgres container (default: jeopardy-clue-verify on 127.0.0.1:55435).
set -euo pipefail
cd "$(dirname "$0")/.."
CONTAINER="${DB_CONTAINER:-jeopardy-clue-verify}"
if ! docker ps --format '{{.Names}}' | grep -qx "$CONTAINER"; then
  echo "Starting scratch Postgres container $CONTAINER..." >&2
  docker run -d --name "$CONTAINER" -e POSTGRES_DB=jeopardy -e POSTGRES_USER=jeopardy -e POSTGRES_PASSWORD=jeopardy -p 127.0.0.1:55435:5432 postgres:16 >/dev/null
  sleep 3
  docker exec -i "$CONTAINER" psql -U jeopardy -d jeopardy -v ON_ERROR_STOP=1 -q < db/init.sql
  docker exec -i "$CONTAINER" psql -U jeopardy -d jeopardy -v ON_ERROR_STOP=1 -q < db/migrate-tags.sql
  for f in db/seed.sql db/seed-*.sql; do
    docker exec -i "$CONTAINER" psql -U jeopardy -d jeopardy -v ON_ERROR_STOP=1 -q < "$f"
  done
fi
exec node scripts/verify-clues.mjs --db-container "$CONTAINER" "$@"
