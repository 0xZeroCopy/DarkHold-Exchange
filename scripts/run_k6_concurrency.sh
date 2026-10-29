#!/usr/bin/env bash
set -e

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR"

rm -f cpp-engine/engine.wal
(cd cpp-engine && ./engine) > /tmp/engine.log 2>&1 &
ENGINE_PID=$!

cleanup() {
  kill $NODE_PID $ENGINE_PID 2>/dev/null || true
  wait $NODE_PID $ENGINE_PID 2>/dev/null || true
}
trap cleanup EXIT

for i in {1..20}; do
  if nc -z 127.0.0.1 9000 2>/dev/null; then break; fi
  sleep 0.2
done

(cd backend && node server.js) > /tmp/gateway.log 2>&1 &
NODE_PID=$!

for i in {1..30}; do
  if curl -s http://127.0.0.1:5000/health | grep -q '"engine":true'; then break; fi
  sleep 0.2
done

/tmp/k6 run "$DIR/k6/ws_high_concurrency.js"

