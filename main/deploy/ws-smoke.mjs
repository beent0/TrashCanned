// Client half of deploy/ws-smoke.sh (KAN-46): opens sockets as the supervisor, publishes a reading,
// and checks that every socket gets nivel.atualizado and alerta.criado within 5 s of the reading.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

// socket.io-client is a backend dev dependency; resolve it from there.
const require = createRequire(new URL('../backend/package.json', import.meta.url));
const { io } = require('socket.io-client');

const { URL_BASE, HOST, CONTEXTO, SOCKETS = '8' } = process.env;
const SENSOR = 'SNS-SIM-001';
const LIMITE_MS = 5000;

const falhar = (msg) => {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
};
const headers = { Host: HOST, 'Content-Type': 'application/json' };

// Publishes from inside the broker pod: port 1883 is not exposed outside the cluster.
// Sensors must connect with client id = username (NFR-34); services keep a random id so they don't take over a live session.
function publicar(utilizador, password, topico, payload, { clientId } = {}) {
  execFileSync('kubectl', [
    '--context', CONTEXTO, '-n', 'trashcanned', 'exec', 'statefulset/mosquitto', '--',
    'mosquitto_pub', '-h', 'localhost', '-p', '1883', '-V', 'mqttv5', '-q', '1',
    ...(clientId ? ['-i', clientId] : []),
    '-u', utilizador, '-P', password, '-t', topico, '-m', JSON.stringify(payload),
  ]);
}

const login = await fetch(`${URL_BASE}/api/v1/exp/auth/login`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ email: 'supervisor@trashcanned.pt', password: 'trashcanned' }),
});
if (!login.ok) falhar(`login returned ${login.status}`);
const { access_token: token } = await login.json();

const lista = await fetch(`${URL_BASE}/api/v1/exp/contentores?limit=100`, {
  headers: { ...headers, Authorization: `Bearer ${token}` },
});
if (!lista.ok) falhar(`/exp/contentores returned ${lista.status}`);
const contentor = (await lista.json()).items.find((c) => c.sensor_id === SENSOR);
if (!contentor) falhar(`no container has sensor ${SENSOR}`);

const sockets = await Promise.all(
  Array.from({ length: Number(SOCKETS) }, () => {
    const socket = io(URL_BASE, {
      path: '/ws',
      transports: ['websocket'],
      auth: { token },
      extraHeaders: { Host: HOST },
      reconnection: false,
      forceNew: true,
    });
    return new Promise((resolve, reject) => {
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', (e) => reject(new Error(`connection refused: ${e.message}`)));
    });
  }),
).catch((e) => falhar(e.message));
console.log(`${sockets.length} sockets connected`);

// A pickup first closes any open fill-level alert left by an earlier run, so the reading opens a new one.
const recolhaEm = new Date();
publicar('svc-core', process.env.MQTT_SVC_CORE_PASSWORD, 'eventos/recolha/registada', {
  recolha_id: 0,
  rota_id: 0,
  paragem_id: 0,
  operador_id: 0,
  contentor_id: contentor.id,
  sensor_id: SENSOR,
  data_hora: recolhaEm.toISOString(),
});
await new Promise((r) => setTimeout(r, 1500));

const leituraEm = Date.now();
const nivel = Math.round((96 + Math.random() * 3.9) * 10) / 10;
const dataHora = new Date(leituraEm).toISOString();

const esperas = sockets.map((socket, i) => {
  const chegou = (evento, aceitar) =>
    new Promise((resolve, reject) => {
      const limite = setTimeout(
        () => reject(new Error(`socket ${i}: ${evento} did not arrive within ${LIMITE_MS} ms`)),
        LIMITE_MS,
      );
      socket.on(evento, (payload) => {
        if (!aceitar(payload)) return;
        clearTimeout(limite);
        resolve(Date.now() - leituraEm);
      });
    });
  return Promise.all([
    chegou('nivel.atualizado', (p) => p.sensor_id === SENSOR && p.data_hora === dataHora),
    chegou('alerta.criado', (p) => p.contentor_id === contentor.id && p.tipo === 'CONTENTOR_CHEIO'),
  ]);
});

publicar(SENSOR, process.env.MQTT_SENSOR_PASSWORD, `sensores/${SENSOR}/leitura`, {
  sensor_id: SENSOR,
  nivel_enchimento: nivel,
  data_hora: dataHora,
}, { clientId: SENSOR });

const tempos = await Promise.all(esperas).catch((e) => falhar(e.message));
const pior = Math.max(...tempos.flat());
sockets.forEach((s) => s.disconnect());
console.log(`OK: ${contentor.id} at ${nivel}% reached all ${sockets.length} sockets (worst case ${pior} ms)`);
process.exit(0);
