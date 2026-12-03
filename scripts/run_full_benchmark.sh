#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
# DarkHold Exchange: Full Benchmark & Stress Test Runner
# Runs all test suites, captures results, and writes a consolidated report.
# Does NOT modify any existing project files.
# ──────────────────────────────────────────────────────────────────────────────
set -e

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR"

RESULTS_FILE="$DIR/benchmark_results.txt"
TIMESTAMP=$(date '+%Y-%m-%d %H:%M:%S %Z')

K6_BIN="/tmp/k6"
if [ ! -f "$K6_BIN" ]; then
  if which k6 >/dev/null 2>&1; then
    K6_BIN="k6"
  else
    echo "ERROR: k6 binary not found at /tmp/k6 or PATH"
    exit 1
  fi
fi

# ── Helper: print section header ──────────────────────────────────────────────
section() {
  echo ""
  echo "=================================================================="
  echo "  $1"
  echo "=================================================================="
  echo ""
}

# ── Initialize results file ──────────────────────────────────────────────────
cat > "$RESULTS_FILE" <<EOF
╔══════════════════════════════════════════════════════════════════════════════╗
║            DarkHold Exchange — Full Benchmark & Stress Test Report          ║
╚══════════════════════════════════════════════════════════════════════════════╝

Generated: $TIMESTAMP
Host:      $(uname -n) ($(uname -sr), $(nproc) CPUs)
Node.js:   $(node --version 2>/dev/null || echo "N/A")
k6:        $($K6_BIN version 2>/dev/null || echo "N/A")
C++ Engine: $(file cpp-engine/engine 2>/dev/null | grep -oP 'ELF.*' || echo "N/A")

EOF

# ──────────────────────────────────────────────────────────────────────────────
# PHASE 1: C++ Engine Unit Tests
# ──────────────────────────────────────────────────────────────────────────────
section "PHASE 1: C++ Matching Engine Unit Tests"

echo "Running: make -C cpp-engine test"
CPP_TEST_OUTPUT=$(make -C cpp-engine test 2>&1) || true
echo "$CPP_TEST_OUTPUT"

cat >> "$RESULTS_FILE" <<EOF
══════════════════════════════════════════════════════════════════════════════
 PHASE 1: C++ Matching Engine Unit Tests
══════════════════════════════════════════════════════════════════════════════
$CPP_TEST_OUTPUT

EOF

# ──────────────────────────────────────────────────────────────────────────────
# PHASE 2: Node.js Gateway Micro-Benchmarks & Price Collar Tests
# ──────────────────────────────────────────────────────────────────────────────
section "PHASE 2: Node.js Gateway Micro-Benchmarks & Price Collar Tests"

echo "Running: npm test --prefix backend"
NODE_TEST_OUTPUT=$(npm test --prefix backend 2>&1) || true
echo "$NODE_TEST_OUTPUT"

cat >> "$RESULTS_FILE" <<EOF
══════════════════════════════════════════════════════════════════════════════
 PHASE 2: Node.js Gateway Micro-Benchmarks & Price Collar Tests
══════════════════════════════════════════════════════════════════════════════
$NODE_TEST_OUTPUT

EOF

# ──────────────────────────────────────────────────────────────────────────────
# PHASE 3: Frontend Build Verification
# ──────────────────────────────────────────────────────────────────────────────
section "PHASE 3: Frontend Build Verification"

echo "Running: npm run build --prefix frontend"
FRONTEND_OUTPUT=$(npm run build --prefix frontend 2>&1) || true
echo "$FRONTEND_OUTPUT"

cat >> "$RESULTS_FILE" <<EOF
══════════════════════════════════════════════════════════════════════════════
 PHASE 3: Frontend Build Verification
══════════════════════════════════════════════════════════════════════════════
$FRONTEND_OUTPUT

EOF

# ──────────────────────────────────────────────────────────────────────────────
# PHASE 4: k6 Full-Pipeline Load Test (Engine + Gateway + k6)
# ──────────────────────────────────────────────────────────────────────────────
section "PHASE 4: k6 Full-Pipeline Load Test"

echo "[PHASE 4] Starting C++ Matching Engine (Port 9000)..."
rm -f cpp-engine/engine.wal
(cd cpp-engine && ./engine) > /tmp/engine_bench.log 2>&1 &
ENGINE_PID=$!

cleanup_phase4() {
  kill $NODE_PID $ENGINE_PID 2>/dev/null || true
  wait $NODE_PID $ENGINE_PID 2>/dev/null || true
}
trap cleanup_phase4 EXIT

for i in $(seq 1 20); do
  if nc -z 127.0.0.1 9000 2>/dev/null; then
    echo "  ✓ C++ Matching Engine is listening on 127.0.0.1:9000"
    break
  fi
  sleep 0.2
done

echo "[PHASE 4] Starting Node.js Gateway (Port 5000)..."
(cd backend && node server.js) > /tmp/gateway_bench.log 2>&1 &
NODE_PID=$!

for i in $(seq 1 30); do
  if curl -s http://127.0.0.1:5000/health | grep -q '"engine":true'; then
    echo "  ✓ Node.js Gateway is ready on http://127.0.0.1:5000 (connected to C++ Engine)"
    break
  fi
  sleep 0.2
done

echo "[PHASE 4] Executing k6 Full-Pipeline Load Test..."
K6_PIPELINE_OUTPUT=$("$K6_BIN" run "$DIR/k6/pipeline_load_test.js" 2>&1) || true
echo "$K6_PIPELINE_OUTPUT"

cat >> "$RESULTS_FILE" <<EOF
══════════════════════════════════════════════════════════════════════════════
 PHASE 4: k6 Full-Pipeline Load Test (pipeline_load_test.js)
══════════════════════════════════════════════════════════════════════════════
$K6_PIPELINE_OUTPUT

EOF

# ──────────────────────────────────────────────────────────────────────────────
# PHASE 5: k6 WebSocket High-Concurrency Stress Test
# ──────────────────────────────────────────────────────────────────────────────
section "PHASE 5: k6 WebSocket High-Concurrency Stress Test"

# Clear WAL between runs for clean state
kill $NODE_PID $ENGINE_PID 2>/dev/null || true
wait $NODE_PID $ENGINE_PID 2>/dev/null || true
sleep 0.5

rm -f cpp-engine/engine.wal
(cd cpp-engine && ./engine) > /tmp/engine_bench2.log 2>&1 &
ENGINE_PID=$!

for i in $(seq 1 20); do
  if nc -z 127.0.0.1 9000 2>/dev/null; then
    echo "  ✓ C++ Matching Engine restarted on 127.0.0.1:9000"
    break
  fi
  sleep 0.2
done

(cd backend && node server.js) > /tmp/gateway_bench2.log 2>&1 &
NODE_PID=$!

for i in $(seq 1 30); do
  if curl -s http://127.0.0.1:5000/health | grep -q '"engine":true'; then
    echo "  ✓ Node.js Gateway is ready on http://127.0.0.1:5000"
    break
  fi
  sleep 0.2
done

echo "[PHASE 5] Executing k6 WebSocket High-Concurrency Stress Test..."
K6_WS_OUTPUT=$("$K6_BIN" run "$DIR/k6/ws_high_concurrency.js" 2>&1) || true
echo "$K6_WS_OUTPUT"

cat >> "$RESULTS_FILE" <<EOF
══════════════════════════════════════════════════════════════════════════════
 PHASE 5: k6 WebSocket High-Concurrency Stress Test (ws_high_concurrency.js)
══════════════════════════════════════════════════════════════════════════════
$K6_WS_OUTPUT

EOF

# ──────────────────────────────────────────────────────────────────────────────
# Shutdown and finalize
# ──────────────────────────────────────────────────────────────────────────────
kill $NODE_PID $ENGINE_PID 2>/dev/null || true
wait $NODE_PID $ENGINE_PID 2>/dev/null || true
trap - EXIT

cat >> "$RESULTS_FILE" <<EOF
══════════════════════════════════════════════════════════════════════════════
 BENCHMARK COMPLETE
══════════════════════════════════════════════════════════════════════════════
All phases completed at: $(date '+%Y-%m-%d %H:%M:%S %Z')
Results saved to: $RESULTS_FILE
EOF

echo ""
echo "=================================================================="
echo "  ALL BENCHMARKS COMPLETE"
echo "  Results saved to: $RESULTS_FILE"
echo "=================================================================="

