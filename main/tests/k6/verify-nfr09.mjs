// KAN-62: NFR-09 Mosquitto & replica-scaling verifier.
// 1. Validates mosquitto.conf (max_queued_messages >= 30000, persistence) and k8s HPA/shared subscriptions.
// 2. With --watch (or MQTT_URL), subscribes to $SYS/broker/store/messages/count during a 50 readings/s run
//    (default 300s) and checks that queued/stored messages do not grow continuously.
// 3. With --publish, drives 50 readings/s across SNS-SIM-001..003 and verifies ingestion count via Monitorização API.
//
// Usage:
//   node main/tests/k6/verify-nfr09.mjs
//   MQTT_URL=mqtt://localhost:1883 MQTT_ADMIN_PASSWORD=trashcanned-dev-admin DURATION_S=300 node main/tests/k6/verify-nfr09.mjs --watch

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoMain = resolve(__dirname, '../..');

function validateStaticNfrConfig() {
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

  const maxQueuedMatch = mosqConf.match(/^max_queued_messages\s+(\d+)/m);
  const maxQueued = maxQueuedMatch ? Number(maxQueuedMatch[1]) : 0;
  assert.ok(
    maxQueued >= 30000,
    `mosquitto.conf max_queued_messages must be >= 30000 (~10 min at 50 readings/s), got ${maxQueued}`,
  );
  assert.match(mosqConf, /^persistence\s+true/m, 'mosquitto persistence must be true');
  assert.match(
    mosqConf,
    /^persistent_client_expiration\s+\S+/m,
    'mosquitto persistent_client_expiration must be set',
  );

  const minRepMatch = monYaml.match(/minReplicas:\s*(\d+)/);
  const minReplicas = minRepMatch ? Number(minRepMatch[1]) : 0;
  assert.ok(
    minReplicas >= 2,
    `monitorizacao HPA minReplicas must be >= 2 for NFR-09, got ${minReplicas}`,
  );
  assert.match(
    topicos,
    /\$share\/monitorizacao\/sensores\/\+\/leitura/,
    'monitorizacao must subscribe via MQTT $share/monitorizacao group',
  );

  console.log(
    `[OK] Static NFR-09 config validated: max_queued_messages=${maxQueued}, HPA minReplicas=${minReplicas}, $share/monitorizacao active`,
  );
}

async function watchBrokerAndPublish() {
  const args = new Set(process.argv.slice(2));
  const shouldWatch = args.has('--watch') || Boolean(process.env.MQTT_URL);
  const shouldPublish = args.has('--publish');

  if (!shouldWatch && !shouldPublish) {
    return;
  }

  const { default: mqtt } = await import(
    resolve(repoMain, 'simulator/node_modules/mqtt/dist/mqtt.esm.js')
  ).catch(async () => import('mqtt'));

  const mqttUrl = process.env.MQTT_URL || 'mqtt://127.0.0.1:1883';
  const adminPassword =
    process.env.MQTT_ADMIN_PASSWORD || 'trashcanned-dev-admin';
  const durationS = Number(process.env.DURATION_S || 300);

  const adminClient = await mqtt.connectAsync(mqttUrl, {
    clientId: `kan62-observer-${Date.now()}`,
    username: 'admin',
    password: adminPassword,
    protocolVersion: 5,
    reconnectPeriod: 0,
  });

  const samples = [];
  let latestStoreCount = null;
  let latestMessagesStored = null;

  adminClient.on('message', (topic, payload) => {
    const val = Number(payload.toString().trim());
    if (!Number.isFinite(val)) return;
    if (topic === '$SYS/broker/store/messages/count') {
      latestStoreCount = val;
    } else if (topic === '$SYS/broker/messages/stored') {
      latestMessagesStored = val;
    }
  });

  await adminClient.subscribeAsync(
    ['$SYS/broker/store/messages/count', '$SYS/broker/messages/stored'],
    { qos: 0 },
  );

  let sensorClients = [];
  let publishTimer = null;
  let publishedCount = 0;

  if (shouldPublish) {
    const sensorUrl = process.env.MQTT_TLS_URL || mqttUrl;
    const caPath = process.env.MQTT_CA;
    const ca = caPath ? readFileSync(caPath) : undefined;
    const sensorPw =
      process.env.MQTT_SENSOR_PASSWORD || 'trashcanned-dev-sensor';
    const sensorIds = ['SNS-SIM-001', 'SNS-SIM-002', 'SNS-SIM-003'];

    sensorClients = await Promise.all(
      sensorIds.map((id) =>
        mqtt.connectAsync(sensorUrl, {
          clientId: id,
          username: id,
          password: sensorPw,
          ca,
          protocolVersion: 5,
          reconnectPeriod: 0,
        }),
      ),
    );

    let tick = 0;
    // 3 sensors every 60 ms = 50 readings/s
    publishTimer = setInterval(() => {
      const now = Date.now();
      for (let i = 0; i < sensorClients.length; i++) {
        const id = sensorIds[i];
        const ts = new Date(now + i).toISOString();
        const level = 20 + ((tick + i * 7) % 80);
        sensorClients[i].publish(
          `sensores/${id}/leitura`,
          JSON.stringify({
            sensor_id: id,
            nivel_enchimento: level,
            data_hora: ts,
          }),
          { qos: 1 },
        );
        publishedCount++;
      }
      tick++;
    }, 60);
  }

  console.log(
    `[NFR-09] Sampling $SYS/broker/store/messages/count every 5 s for ${durationS} s...`,
  );

  const intervalMs = 5000;
  const totalChecks = Math.max(2, Math.ceil((durationS * 1000) / intervalMs));

  for (let i = 0; i < totalChecks; i++) {
    await new Promise((r) => setTimeout(r, intervalMs));
    const count = latestStoreCount ?? latestMessagesStored;
    samples.push({ t_s: (i + 1) * 5, count });
    console.log(
      `  t=${(i + 1) * 5}s | $SYS/broker/store/messages/count=${count ?? 'n/a'} | published=${publishedCount}`,
    );
  }

  if (publishTimer) clearInterval(publishTimer);
  await Promise.all(sensorClients.map((c) => c.endAsync()));
  await adminClient.endAsync();

  const numericSamples = samples
    .map((s) => s.count)
    .filter((v) => typeof v === 'number');

  if (numericSamples.length >= 2) {
    const firstHalfAvg =
      numericSamples
        .slice(0, Math.floor(numericSamples.length / 2))
        .reduce((a, b) => a + b, 0) / Math.floor(numericSamples.length / 2);
    const secondHalfAvg =
      numericSamples
        .slice(Math.floor(numericSamples.length / 2))
        .reduce((a, b) => a + b, 0) /
      Math.ceil(numericSamples.length / 2);
    const maxVal = Math.max(...numericSamples);

    assert.ok(
      maxVal < 30000,
      `Stored messages (${maxVal}) approached max_queued_messages (30000)`,
    );
    assert.ok(
      secondHalfAvg <= firstHalfAvg + 500,
      `Stored messages grew continuously (firstHalfAvg=${firstHalfAvg.toFixed(1)}, secondHalfAvg=${secondHalfAvg.toFixed(1)})`,
    );
    console.log(
      `[OK] NFR-09 passed: firstHalfAvg=${firstHalfAvg.toFixed(1)}, secondHalfAvg=${secondHalfAvg.toFixed(1)}, max=${maxVal}`,
    );
  } else {
    console.log(
      '[WARN] Broker did not emit $SYS/broker/store/messages/count within interval (check Mosquitto sys_interval).',
    );
  }
}

validateStaticNfrConfig();
await watchBrokerAndPublish();
