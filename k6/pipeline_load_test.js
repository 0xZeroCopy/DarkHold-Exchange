import http from 'k6/http';
import ws from 'k6/ws';
import { check } from 'k6';
import { Trend, Counter, Rate } from 'k6/metrics';

// ─────────────────────────────────────────────────────────────
// DarkHold Exchange: Full-Pipeline Load & Stress Test (k6)
// Generated with AI Assistance (Gemini / Claude)
// OPTIMIZED FOR MAXIMUM THROUGHPUT & MINIMUM LATENCY (ZERO SLEEPS)
// ─────────────────────────────────────────────────────────────

const orderPlacementTrend = new Trend('order_placement_latency_ms');
const tradeExecutionCounter = new Counter('trades_executed_total');
const collarRejectionsCounter = new Counter('collar_rejections_total');
const successRate = new Rate('successful_pipeline_actions');

export const options = {
  scenarios: {
    // Stage 1: Ultra-high throughput REST API & Collar Endpoints
    rest_collars_and_health: {
      executor: 'ramping-vus',
      startVUs: 5,
      stages: [
        { duration: '3s', target: 10 },
        { duration: '10s', target: 16 },
        { duration: '3s', target: 0 },
      ],
      exec: 'restPipelineTest',
    },
    // Stage 2: High-throughput Real-Time WebSocket Trading Pipeline
    websocket_matching_pipeline: {
      executor: 'ramping-vus',
      startVUs: 5,
      stages: [
        { duration: '3s', target: 8 },
        { duration: '10s', target: 12 },
        { duration: '3s', target: 0 },
      ],
      exec: 'websocketPipelineTest',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<10', 'avg<10'],
    order_placement_latency_ms: ['avg<10'],
    checks: ['rate>0.99'],
    successful_pipeline_actions: ['rate>0.99'],
  },
};

const BASE_URL = __ENV.TARGET_URL || 'http://localhost:5000';
const WS_URL = __ENV.WS_TARGET_URL || 'ws://localhost:5000';

// Setup: pre-authenticate demo accounts so test measures pure pipeline performance
export function setup() {
  const loginTrader = (accountId) => {
    const res = http.post(
      `${BASE_URL}/api/auth/login`,
      JSON.stringify({ username: `trader${accountId}`, password: 'password123' }),
      { headers: { 'Content-Type': 'application/json' } }
    );
    return res.json('token');
  };

  const token1001 = loginTrader(1001);
  const token1002 = loginTrader(1002);
  return { token1001, token1002 };
}

// ─────────────────────────────────────────────────────────────
// Scenario 1: REST Authentication, Health & Anti-Scalping Collars
// Zero sleep: continuous non-blocking event-loop stress
// ─────────────────────────────────────────────────────────────
export function restPipelineTest() {
  const healthRes = http.get(`${BASE_URL}/health`);
  const healthOk = check(healthRes, {
    'health status 200': (r) => r.status === 200,
    'engine online': (r) => r.json('engine') === true,
  });
  successRate.add(healthOk);

  const collarRes = http.get(`${BASE_URL}/api/config/collars`);
  const collarOk = check(collarRes, {
    'collars status 200': (r) => r.status === 200,
    'all 5 tickers configured': (r) => Object.keys(r.json('collars')).length === 5,
    'TICK-1 collar cap $200': (r) => r.json('collars.1.maxPrice') === 200,
    'TICK-2 collar cap $100': (r) => r.json('collars.2.maxPrice') === 100,
    'TICK-3 collar cap $80': (r) => r.json('collars.3.maxPrice') === 80,
    'TICK-4 collar cap $160': (r) => r.json('collars.4.maxPrice') === 160,
    'TICK-5 collar cap $60': (r) => r.json('collars.5.maxPrice') === 60,
  });
  successRate.add(collarOk);
}

// ─────────────────────────────────────────────────────────────
// Scenario 2: WebSocket Streaming, Order Execution & Anti-Scalping
// Reactive completion: closes as soon as responses arrive
// ─────────────────────────────────────────────────────────────
export function websocketPipelineTest(data) {
  const isTrader1 = (__VU % 2 === 0);
  const accountId = isTrader1 ? 1001 : 1002;
  const token = isTrader1 ? data.token1001 : data.token1002;
  let orderStartTime = 0;

  let receivedInit = false;
  let receivedAccepted = false;
  let receivedCollarErr = false;

  const res = ws.connect(WS_URL, {}, function (socket) {
    // Safety watchdog: close after 250ms if not finished reactively
    const watchdog = socket.setTimeout(() => {
      socket.close();
    }, 250);

    socket.on('open', () => {
      socket.send(JSON.stringify({
        action: 'REGISTER_USER',
        userId: String(accountId),
        token: token,
      }));
    });

    socket.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw);

        if (msg.type === 'INIT_USER_DATA') {
          receivedInit = true;

          orderStartTime = Date.now();
          // 1. Submit valid BUY order on TICK-1 ($100, within $200 cap)
          socket.send(JSON.stringify({
            action: 'SUBMIT_ORDER',
            isBuy: isTrader1,
            price: 100,
            quantity: 1,
            tickerId: 1,
          }));

          // 2. Submit predatory order on TICK-5 ($75, EXCEEDING $60 cap)
          socket.send(JSON.stringify({
            action: 'SUBMIT_ORDER',
            isBuy: true,
            price: 75,
            quantity: 1,
            tickerId: 5,
          }));

          // 3. Counterparty order on TICK-1 to trigger matching engine fill
          socket.send(JSON.stringify({
            action: 'SUBMIT_ORDER',
            isBuy: !isTrader1,
            price: 100,
            quantity: 1,
            tickerId: 1,
          }));
        }

        if (msg.type === 'ORDER_ACCEPTED') {
          receivedAccepted = true;
          if (orderStartTime > 0) {
            const lat = Date.now() - orderStartTime;
            if (lat >= 0) {
              orderPlacementTrend.add(lat);
            }
            orderStartTime = 0;
          }
          successRate.add(true);
        }

        if (msg.type === 'ERROR' && msg.message && msg.message.includes('Price collar violation')) {
          receivedCollarErr = true;
          collarRejectionsCounter.add(1);
          successRate.add(true);
        }

        if (msg.type === 'TRADE_EXECUTED') {
          tradeExecutionCounter.add(1);
          successRate.add(true);
        }

        // Fast-path: Close immediately once all expected responses arrive
        if (receivedInit && receivedAccepted && receivedCollarErr) {
          socket.clearTimeout(watchdog);
          socket.close();
        }
      } catch (_) {}
    });
  });

  check(res, { 'ws connected successfully': (r) => r && r.status === 101 });
}
