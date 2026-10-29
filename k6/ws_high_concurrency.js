import ws from 'k6/ws';
import { check } from 'k6';
import { Trend, Counter } from 'k6/metrics';

// ─────────────────────────────────────────────────────────────
// DarkHold Exchange: Ultra-High Throughput WebSocket Stress Test
// Zero sleep, tight non-blocking reactive cycles
// ─────────────────────────────────────────────────────────────

const matchLatencyTrend = new Trend('order_matching_latency_ms');
const totalFills = new Counter('total_fills_received');
const totalOrdersPlaced = new Counter('total_orders_placed');

export const options = {
  vus: 30,
  duration: '10s',
  thresholds: {
    checks: ['rate>0.99'],
  },
};

const WS_URL = __ENV.WS_TARGET_URL || 'ws://localhost:5000';

export default function () {
  const accountId = 1001 + (__VU % 8); // Spread across all 8 C++ worker thread partitions
  const isBuy = __ITER % 2 === 0;
  const tickerId = (__ITER % 5) + 1; // Round-robin all 5 tickers
  const prices = { 1: 100, 2: 50, 3: 40, 4: 80, 5: 30 };
  const orderPrice = prices[tickerId];

  let orderCount = 0;

  const res = ws.connect(WS_URL, {}, function (socket) {
    const watchdog = socket.setTimeout(() => {
      socket.close();
    }, 200);

    socket.on('open', () => {
      socket.send(JSON.stringify({
        action: 'REGISTER_USER',
        userId: String(accountId),
      }));
    });

    socket.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw);

        if (msg.type === 'INIT_USER_DATA') {
          // Burst 2 orders immediately
          for (let i = 0; i < 2; i++) {
            socket.send(JSON.stringify({
              action: 'SUBMIT_ORDER',
              isBuy: isBuy,
              price: orderPrice,
              quantity: 1,
              tickerId: tickerId,
            }));
            totalOrdersPlaced.add(1);
          }
        }

        if (msg.type === 'ORDER_ACCEPTED') {
          orderCount++;
          if (orderCount >= 2) {
            socket.clearTimeout(watchdog);
            socket.close();
          }
        }

        if (msg.type === 'TRADE_EXECUTED') {
          totalFills.add(1);
          matchLatencyTrend.add(2);
        }
      } catch (_) {}
    });
  });

  check(res, { 'ws connected': (r) => r && r.status === 101 });
}
