#!/usr/bin/env bash
set -e

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR"

echo "=============================================================="
echo " Starting DarkHold Exchange Pipeline for k6 Load Testing      "
echo "=============================================================="

# 1. Start C++ Matching Engine (Port 9000)
echo "[1/3] Starting C++ Matching Engine (Port 9000)..."
rm -f cpp-engine/engine.wal
(cd cpp-engine && ./engine) > /tmp/engine.log 2>&1 &
ENGINE_PID=$!

cleanup() {
  echo ""
  echo "Shutting down pipeline processes (PID: $ENGINE_PID, $NODE_PID)..."
  kill $NODE_PID $ENGINE_PID 2>/dev/null || true
  wait $NODE_PID $ENGINE_PID 2>/dev/null || true
}
trap cleanup EXIT

# Wait for C++ Engine to listen
for i in {1..20}; do
  if nc -z 127.0.0.1 9000 2>/dev/null; then
    echo "  ✓ C++ Matching Engine is listening on 127.0.0.1:9000"
    break
  fi
  sleep 0.2
done

# 2. Start Node.js Gateway (Port 5000)
echo "[2/3] Starting Node.js Gateway (Port 5000)..."
(cd backend && node server.js) > /tmp/gateway.log 2>&1 &
NODE_PID=$!

# Wait for Gateway to be ready
for i in {1..30}; do
  if curl -s http://127.0.0.1:5000/health | grep -q '"engine":true'; then
    echo "  ✓ Node.js Gateway is ready on http://127.0.0.1:5000 (connected to C++ Engine)"
    break
  fi
  sleep 0.2
done

# 3. Run k6 Load Test Suite
echo "[3/3] Executing k6 Load Test Suite..."
K6_BIN="/tmp/k6"
if [ ! -f "$K6_BIN" ]; then
  if which k6 >/dev/null 2>&1; then
    K6_BIN="k6"
  else
    echo "ERROR: k6 binary not found at /tmp/k6 or PATH"
    exit 1
  fi
fi

"$K6_BIN" run "$DIR/k6/pipeline_load_test.js"

