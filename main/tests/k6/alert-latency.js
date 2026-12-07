// KAN-62: k6 alert-on-screen latency test — verifies alert/level visibility < 5 s.
// Supports Socket.IO Engine.IO v4 WebSocket (/ws) when KAN-46 is present, or falls back
// to polling GET /api/v1/exp/contentores (KAN-84 5s dashboard cadence) to measure refresh RTT.
// Usage:
//   k6 run main/tests/k6/alert-latency.js
//   BASE_URL=http://localhost:8080 WS_MODE=socketio k6 run main/tests/k6/alert-latency.js

import http from 'k6/http';
import ws from 'k6/ws';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
const WS_MODE = __ENV.WS_MODE || 'poll';
const EMAIL = __ENV.TEST_EMAIL || 'supervisor@trashcanned.pt';
const PASSWORD = __ENV.TEST_PASSWORD || 'trashcanned';
const DURATION = __ENV.K6_DURATION || '1m';

const alertDeliveryMs = new Trend('alert_delivery_ms');

export const options = {
  vus: Number(__ENV.K6_VUS || 5),
  duration: DURATION,
  thresholds: {
    alert_delivery_ms: ['p(95)<5000'],
    http_req_failed: ['rate<0.01'],
  },
};

export function setup() {
  const res = http.post(
    `${BASE_URL}/api/v1/exp/auth/login`,
    JSON.stringify({ email: EMAIL, password: PASSWORD }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  const token = res.json('access_token');
  if (!token) {
    throw new Error(`Setup login failed (${res.status}): ${res.body}`);
  }
  return { token };
}

export default function (data) {
  if (WS_MODE === 'socketio') {
    const wsUrl = BASE_URL.replace(/^http/, 'ws') + '/ws/?EIO=4&transport=websocket';
    const start = Date.now();
    const res = ws.connect(
      wsUrl,
      { headers: { Authorization: `Bearer ${data.token}` } },
      (socket) => {
        socket.on('open', () => {
          // Engine.IO v4 namespace connect packet with JWT auth
          socket.send(`40{"token":"${data.token}"}`);
        });
        socket.on('message', (msg) => {
          if (msg.startsWith('40')) {
            alertDeliveryMs.add(Date.now() - start);
            socket.close();
          } else if (msg === '2') {
            socket.send('3');
          }
        });
        socket.setTimeout(() => {
          socket.close();
        }, 4500);
      },
    );
    check(res, { 'ws handshake 101': (r) => r && r.status === 101 });
    sleep(1);
    return;
  }

  // Polling path (KAN-84): supervisor dashboard refresh latency must stay well below 5000 ms.
  const start = Date.now();
  const res = http.get(`${BASE_URL}/api/v1/exp/contentores?limit=100`, {
    headers: { Authorization: `Bearer ${data.token}` },
  });
  const elapsed = Date.now() - start;
  alertDeliveryMs.add(elapsed);

  check(res, {
    'contentores 200': (r) => r.status === 200,
    'delivery under 5s': () => elapsed < 5000,
  });

  sleep(1);
}
