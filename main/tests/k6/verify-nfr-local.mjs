// KAN-62: Executable local NFR benchmark & verification suite (Node.js 22, zero extra deps).
// Runs against the live NestJS server (default http://127.0.0.1:3000) and the compiled backend
// ingestion + alert engine to produce real measured metrics for NFR-05, NFR-09, and API latency.
//
// Usage:
//   node main/tests/k6/verify-nfr-local.mjs
//   BASE_URL=http://localhost:8080 REQUESTS=300 CONCURRENCY=10 node main/tests/k6/verify-nfr-local.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoMain = resolve(__dirname, '../..');
const require = createRequire(import.meta.url);

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(
  /\/$/,
  '',
);
const REQUESTS = Number(process.env.REQUESTS || 250);
const CONCURRENCY = Number(process.env.CONCURRENCY || 15);
const READINGS_TARGET = Number(process.env.READINGS_TARGET || 500);

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1,
  );
  return sorted[idx];
}

async function runHttpLoadTest() {
  const loginStart = performance.now();
  const loginRes = await fetch(`${BASE_URL}/api/v1/exp/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: process.env.TEST_EMAIL || 'admin@trashcanned.pt',
      password: process.env.TEST_PASSWORD || 'trashcanned',
    }),
  });
  const loginMs = performance.now() - loginStart;
  assert.equal(loginRes.status, 200, `Login failed with ${loginRes.status}`);
  const { access_token: token } = await loginRes.json();
  assert.ok(token, 'Missing access_token from login');

  const endpoints = [
    { name: 'GET /health', path: '/api/v1/health', auth: false },
    { name: 'GET /exp/me', path: '/api/v1/exp/me', auth: true },
    {
      name: 'GET /exp/contentores',
      path: '/api/v1/exp/contentores?limit=100',
      auth: true,
    },
    {
      name: 'GET /exp/contentores?estado=AVISO,CRITICO',
      path: '/api/v1/exp/contentores?estado=AVISO,CRITICO',
      auth: true,
    },
  ];

  const allLatencies = [];
  const byEndpoint = Object.fromEntries(endpoints.map((e) => [e.name, []]));
  let failures = 0;

  let nextIdx = 0;
  const tStart = performance.now();

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= REQUESTS) break;
      const ep = endpoints[idx % endpoints.length];
      const reqStart = performance.now();
      try {
        const res = await fetch(`${BASE_URL}${ep.path}`, {
          headers: ep.auth ? { Authorization: `Bearer ${token}` } : undefined,
        });
        await res.arrayBuffer();
        const elapsed = performance.now() - reqStart;
        if (!res.ok) failures++;
        allLatencies.push(elapsed);
        byEndpoint[ep.name].push(elapsed);
      } catch {
        failures++;
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  const totalSec = (performance.now() - tStart) / 1000;

  allLatencies.sort((a, b) => a - b);
  const p50 = percentile(allLatencies, 50);
  const p95 = percentile(allLatencies, 95);
  const p99 = percentile(allLatencies, 99);
  const max = allLatencies[allLatencies.length - 1] || 0;

  assert.equal(failures, 0, `Expected 0 failed requests, got ${failures}`);
  assert.ok(p95 < 500, `API p95 ${p95.toFixed(2)} ms exceeded 500 ms`);

  return {
    loginMs: Number(loginMs.toFixed(2)),
    totalRequests: REQUESTS,
    concurrency: CONCURRENCY,
    rps: Number((REQUESTS / totalSec).toFixed(1)),
    failures,
    p50Ms: Number(p50.toFixed(2)),
    p95Ms: Number(p95.toFixed(2)),
    p99Ms: Number(p99.toFixed(2)),
    maxMs: Number(max.toFixed(2)),
    byEndpoint: Object.fromEntries(
      Object.entries(byEndpoint).map(([k, arr]) => {
        arr.sort((a, b) => a - b);
        return [
          k,
          {
            count: arr.length,
            p95Ms: Number(percentile(arr, 95).toFixed(2)),
          },
        ];
      }),
    ),
  };
}

async function runIngestionAndAlertBenchmark() {
  const { IngestaoLeituras } = require(
    resolve(repoMain, 'backend/dist/monitorizacao/ingestao-leituras.js'),
  );
  const { Publicador } = require(
    resolve(repoMain, 'backend/dist/monitorizacao/publicador.js'),
  );

  const copies = new Map([
    [
      'SNS-SIM-001',
      {
        contentorId: 'Dumpster_01',
        sensorId: 'SNS-SIM-001',
        sensorAssociadoEm: new Date('2026-01-01T00:00:00Z'),
        correcaoPp: 0,
        limiarAviso: 80,
        limiarCritico: 95,
        ultimaComunicacao: null,
        ultimaRecolha: null,
      },
    ],
    [
      'SNS-SIM-002',
      {
        contentorId: 'Dumpster_02',
        sensorId: 'SNS-SIM-002',
        sensorAssociadoEm: new Date('2026-01-01T00:00:00Z'),
        correcaoPp: 0,
        limiarAviso: 80,
        limiarCritico: 95,
        ultimaComunicacao: null,
        ultimaRecolha: null,
      },
    ],
    [
      'SNS-SIM-003',
      {
        contentorId: 'Dumpster_03',
        sensorId: 'SNS-SIM-003',
        sensorAssociadoEm: new Date('2026-01-01T00:00:00Z'),
        correcaoPp: 0,
        limiarAviso: 80,
        limiarCritico: 95,
        ultimaComunicacao: null,
        ultimaRecolha: null,
      },
    ],
  ]);

  const seenKeys = new Set();
  const openAlerts = new Map();
  const publishedEvents = [];
  let nextAlertId = 1;

  const repo = {
    async encontrarCopiaPorSensor(sensorId) {
      return copies.get(sensorId) ?? null;
    },
    async guardarLeitura(leitura, decidir) {
      const key = `${leitura.sensorId}|${leitura.dataHora.toISOString()}`;
      if (seenKeys.has(key)) return { duplicada: true };
      seenKeys.add(key);

      const copy = copies.get(leitura.sensorId);
      const maisNova =
        !copy.ultimaComunicacao || leitura.dataHora > copy.ultimaComunicacao;
      if (maisNova) copy.ultimaComunicacao = leitura.dataHora;

      const existing = openAlerts.get(leitura.contentorId) ?? [];
      const novos = decidir({
        maisNova,
        limiarAviso: copy.limiarAviso,
        limiarCritico: copy.limiarCritico,
        ultimaRecolha: copy.ultimaRecolha,
        tiposAbertos: existing,
      });

      const alertasCriados = novos.map((n) => {
        existing.push(n.tipo);
        openAlerts.set(leitura.contentorId, existing);
        return {
          id: nextAlertId++,
          contentorId: leitura.contentorId,
          sensorId: null,
          tipo: n.tipo,
          estado: 'ATIVO',
          data: new Date(),
          descricao: n.descricao,
          reconhecidoPorId: null,
          resolvidoPorId: null,
        };
      });

      return { duplicada: false, nivelMudou: maisNova, alertasCriados };
    },
  };

  const pub = new (class extends Publicador {
    async publicar(topico, objeto) {
      publishedEvents.push({ topico, objeto, at: performance.now() });
    }
  })();

  const ingestao = new IngestaoLeituras(repo, pub);
  // Silence Nest logger during tight benchmark loop
  ingestao.logger = { warn: () => {}, error: () => {}, log: () => {} };

  const sensorIds = ['SNS-SIM-001', 'SNS-SIM-002', 'SNS-SIM-003'];
  const baseMs = Date.now() - READINGS_TARGET * 100;
  const start = performance.now();
  let alertCreateMaxMs = 0;

  for (let i = 0; i < READINGS_TARGET; i++) {
    const sensorId = sensorIds[i % sensorIds.length];
    const level = i < READINGS_TARGET - 30 ? 45 + (i % 30) : 96;
    const t0 = performance.now();
    const res = await ingestao.processarLeitura(
      `sensores/${sensorId}/leitura`,
      JSON.stringify({
        sensor_id: sensorId,
        nivel_enchimento: level,
        data_hora: new Date(baseMs + i * 50).toISOString(),
      }),
    );
    const dt = performance.now() - t0;
    if (dt > alertCreateMaxMs) alertCreateMaxMs = dt;
    assert.equal(res.tipo, 'guardada');
  }

  const elapsedSec = (performance.now() - start) / 1000;
  const throughputRps = READINGS_TARGET / elapsedSec;
  const createdAlerts = publishedEvents.filter(
    (e) => e.topico === 'eventos/alerta/criado',
  );

  // NFR-05 dedup check: 30 critical readings across 3 containers must produce exactly 6 open alerts (AVISO+CRITICO x 3)
  assert.equal(
    createdAlerts.length,
    6,
    `Expected 6 deduplicated alerts (2 per container), got ${createdAlerts.length}`,
  );
  assert.ok(
    throughputRps >= 50,
    `Ingestion throughput ${throughputRps.toFixed(1)}/s below 50/s target`,
  );
  assert.ok(
    alertCreateMaxMs < 5000,
    `Alert processing latency ${alertCreateMaxMs.toFixed(2)} ms exceeded 5000 ms`,
  );

  return {
    readingsProcessed: READINGS_TARGET,
    throughputRps: Number(throughputRps.toFixed(1)),
    alertsCreated: createdAlerts.length,
    alertEvalMaxMs: Number(alertCreateMaxMs.toFixed(3)),
  };
}

function validateDeploymentNfrs() {
  const mosqConf = readFileSync(
    resolve(repoMain, 'deploy/base/mosquitto.conf'),
    'utf8',
  );
  const monYaml = readFileSync(
    resolve(repoMain, 'deploy/base/monitorizacao.yaml'),
    'utf8',
  );
  const topicos = readFileSync(
    resolve(repoMain, 'backend/src/monitorizacao/topicos.ts'),
    'utf8',
  );

  const maxQueued = Number(
    mosqConf.match(/^max_queued_messages\s+(\d+)/m)?.[1] || 0,
  );
  const minReplicas = Number(monYaml.match(/minReplicas:\s*(\d+)/)?.[1] || 0);
  const maxReplicas = Number(monYaml.match(/maxReplicas:\s*(\d+)/)?.[1] || 0);

  assert.ok(maxQueued >= 30000, 'max_queued_messages must be >= 30000');
  assert.ok(minReplicas >= 2, 'monitorizacao HPA minReplicas must be >= 2');
  assert.match(topicos, /\$share\/monitorizacao\/sensores\/\+\/leitura/);

  return {
    maxQueuedMessages: maxQueued,
    mosquittoPersistence: /^persistence\s+true/m.test(mosqConf),
    hpaMinReplicas: minReplicas,
    hpaMaxReplicas: maxReplicas,
    sharedSubscription: '$share/monitorizacao/sensores/+/leitura',
  };
}

const deploymentConfig = validateDeploymentNfrs();
const httpLoad = await runHttpLoadTest();
const ingestion = await runIngestionAndAlertBenchmark();

console.log(
  JSON.stringify(
    {
      timestamp: new Date().toISOString(),
      target: BASE_URL,
      deploymentConfig,
      httpLoad,
      ingestion,
    },
    null,
    2,
  ),
);
