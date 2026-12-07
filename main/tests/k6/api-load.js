// KAN-62: k6 API load test — verifies Experience & System API p95 < 500 ms under sustained load
// alongside 50 readings/s MQTT ingestion.
// Usage:
//   k6 run main/tests/k6/api-load.js
//   BASE_URL=http://trashcanned.localhost:8081 K6_DURATION=5m K6_RATE=20 k6 run main/tests/k6/api-load.js

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
const MONITORIZACAO_URL = (__ENV.MONITORIZACAO_URL || '').replace(/\/$/, '');
const INTERNAL_TOKEN = __ENV.INTERNAL_SERVICE_TOKEN || '';
const EMAIL = __ENV.TEST_EMAIL || 'admin@trashcanned.pt';
const PASSWORD = __ENV.TEST_PASSWORD || 'trashcanned';
const DURATION = __ENV.K6_DURATION || '5m';
const RATE = Number(__ENV.K6_RATE || 20);

const healthDuration = new Trend('health_duration_ms');
const meDuration = new Trend('me_duration_ms');
const contentoresDuration = new Trend('contentores_duration_ms');
const leiturasDuration = new Trend('leituras_duration_ms');

export const options = {
  scenarios: {
    api_sustained: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: Math.max(10, RATE),
      maxVUs: Math.max(50, RATE * 3),
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.01'],
    health_duration_ms: ['p(95)<500'],
    me_duration_ms: ['p(95)<500'],
    contentores_duration_ms: ['p(95)<500'],
  },
};

export function setup() {
  const loginRes = http.post(
    `${BASE_URL}/api/v1/exp/auth/login`,
    JSON.stringify({ email: EMAIL, password: PASSWORD }),
    { headers: { 'Content-Type': 'application/json' } },
  );

  check(loginRes, {
    'login status 200': (r) => r.status === 200,
    'login returned access_token': (r) => Boolean(r.json('access_token')),
  });

  const token = loginRes.json('access_token');
  if (!token) {
    throw new Error(`Setup login failed (${loginRes.status}): ${loginRes.body}`);
  }
  return { token };
}

export default function (data) {
  const authHeaders = {
    headers: { Authorization: `Bearer ${data.token}` },
  };

  const healthRes = http.get(`${BASE_URL}/api/v1/health`);
  healthDuration.add(healthRes.timings.duration);
  check(healthRes, {
    'health 200': (r) => r.status === 200,
  });

  const meRes = http.get(`${BASE_URL}/api/v1/exp/me`, authHeaders);
  meDuration.add(meRes.timings.duration);
  check(meRes, {
    'me 200': (r) => r.status === 200,
  });

  const contentoresRes = http.get(
    `${BASE_URL}/api/v1/exp/contentores?limit=100`,
    authHeaders,
  );
  contentoresDuration.add(contentoresRes.timings.duration);
  check(contentoresRes, {
    'contentores 200': (r) => r.status === 200,
    'contentores has items': (r) => Array.isArray(r.json('items')),
  });

  const filteredRes = http.get(
    `${BASE_URL}/api/v1/exp/contentores?estado=AVISO,CRITICO`,
    authHeaders,
  );
  contentoresDuration.add(filteredRes.timings.duration);
  check(filteredRes, {
    'contentores filtered 200': (r) => r.status === 200,
  });

  if (MONITORIZACAO_URL && INTERNAL_TOKEN) {
    const leiturasRes = http.get(
      `${MONITORIZACAO_URL}/api/v1/process/monitorizacao/leituras?limit=20`,
      { headers: { Authorization: `Bearer ${INTERNAL_TOKEN}` } },
    );
    leiturasDuration.add(leiturasRes.timings.duration);
    check(leiturasRes, {
      'process leituras 200': (r) => r.status === 200,
    });
  }

  sleep(0.1);
}
