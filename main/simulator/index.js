// Sensor simulator (KAN-48): each sensor is its own MQTT client publishing on sensores/{sensor_id}/leitura (QoS 1).
// Config and behaviour: decisions doc §7 and .env.example.
import { readFileSync } from 'node:fs';
import mqtt from 'mqtt';
import { BrokerIndisponivel, LoginRecusado, criarControlo } from './controlo.js';
import { guardarSensores, lerSensores } from './persistencia.js';
import { criarServidor } from './servidor.js';
import {
  ZONAS_PADRAO,
  atrasoReligacao,
  guardar,
  horaAcores,
  proximoNivel,
  recusadoPorCredenciais,
  sensoresDaConfig,
  taxaAtual,
} from './sim.js';

const env = process.env;
const url = env.MQTT_URL || 'mqtt://localhost:1883';
const ca = env.MQTT_CA ? readFileSync(env.MQTT_CA) : undefined;
const intervalMs = Number(env.INTERVAL_MS || 5000);
const speed = Number(env.SPEED || 1);
const MAX_BUFFER = 500;
const zonas = { ...ZONAS_PADRAO, ...JSON.parse(env.ZONAS_JSON || '{}') };

const configs = sensoresDaConfig(env, zonas);

// MQTT.js only retries at a fixed period, so reconnection is driven here with backoff.
function ligar(nome, username, password) {
  const client = mqtt.connect(url, {
    clientId: nome,
    username: password ? username : undefined,
    password,
    ca,
    protocolVersion: 5,
    reconnectPeriod: 0,
  });
  let tentativa = 0;
  client.on('connect', () => {
    tentativa = 0;
    console.log(`${nome}: ligado a ${url}`);
  });
  // end() marks the client as disconnecting: a removed or refused sensor must not come back.
  client.on('close', () => {
    if (!client.disconnecting) setTimeout(() => client.reconnect(), atrasoReligacao(tentativa++));
  });
  client.on('error', (err) => console.error(`${nome}: ${err.message}`));
  return client;
}

function enviar(s) {
  while (s.client.connected && s.buffer.length) {
    const leitura = s.buffer.shift();
    s.client.publish(`sensores/${s.id}/leitura`, JSON.stringify(leitura), { qos: 1 }, (err) => {
      if (err) console.error(`${s.id}: publicação recusada: ${err.message}`);
    });
  }
}

function publicar(s, agora = Date.now()) {
  guardar(
    s.buffer,
    { sensor_id: s.id, nivel_enchimento: Number(s.nivel.toFixed(1)), data_hora: new Date(agora).toISOString() },
    MAX_BUFFER,
  );
  enviar(s);
}

const inicio = Date.now();
const sensores = configs.map((c) => {
  const s = { ...c, nivel: Math.random() * 50, buffer: [], origem: 'ambiente' };
  s.client = ligar(c.id, c.id, c.password);
  s.client.on('connect', () => enviar(s));
  return s;
});

const ficheiroSensores = env.SIM_SENSORES_FICHEIRO || '/data/sensores.json';
const TIMEOUT_LIGACAO_MS = 10_000;

// Looks the sensor up by client so the wiring also covers sensors that join the list only after their first connect.
function ligarSensorMqtt(id, password) {
  const client = ligar(id, id, password);
  client.on('connect', () => {
    const s = sensores.find((x) => x.client === client);
    if (s) enviar(s);
  });
  return client;
}

// Interactive add: resolves on the first accepted CONNACK; a refused login or an unreachable broker rejects and closes the client.
function ligarSensor(id, password) {
  return new Promise((resolve, reject) => {
    const client = ligarSensorMqtt(id, password);
    const falhar = (erro) => {
      clearTimeout(prazo);
      client.end(true);
      reject(erro);
    };
    const prazo = setTimeout(() => falhar(new BrokerIndisponivel()), TIMEOUT_LIGACAO_MS);
    client.once('connect', () => {
      clearTimeout(prazo);
      client.off('error', aoErro);
      resolve(client);
    });
    const aoErro = (err) => recusadoPorCredenciais(err) && falhar(new LoginRecusado(id));
    client.on('error', aoErro);
  });
}

const guardarAdicionados = (lista) => guardarSensores(ficheiroSensores, lista);
const controlo = criarControlo({ sensores, zonas, speed, inicio, publicar, ligarSensor, guardarSensores: guardarAdicionados });

// Saved sensors join at once and keep retrying while the broker is down; only a refused login drops one.
for (const c of lerSensores(ficheiroSensores)) {
  if (!c?.sensor_id || !zonas[c.zona] || sensores.some((x) => x.id === c.sensor_id)) {
    console.error(`sensor guardado ignorado: ${JSON.stringify(c?.sensor_id)}`);
    continue;
  }
  const client = ligarSensorMqtt(c.sensor_id, c.password);
  const s = { id: c.sensor_id, zona: c.zona, password: c.password, taxa_pct_h: c.taxa_pct_h, nivel: Math.random() * 50, buffer: [], client, origem: 'adicionado' };
  sensores.push(s);
  client.once('connect', () => client.off('error', recusado));
  const recusado = (err) => {
    if (!recusadoPorCredenciais(err)) return;
    client.end(true);
    sensores.splice(sensores.indexOf(s), 1);
    controlo.guardar();
    console.error(`${s.id}: password MQTT recusada, sensor removido dos guardados`);
  };
  client.on('error', recusado);
}

// Test-only: learns about pickups so the sensor restarts from an empty container. Sensors themselves never subscribe (NFR-34).
const observador = ligar('sim-observador', env.OBSERVER_USERNAME, env.OBSERVER_PASSWORD);
observador.on('connect', () => observador.subscribe('eventos/recolha/registada', { qos: 1 }));
observador.on('message', (_topico, payload) => {
  try {
    const s = sensores.find((x) => x.id === JSON.parse(payload).sensor_id);
    if (!s) return;
    s.nivel = 0;
    console.log(`${s.id}: recolha registada, nível reposto a 0`);
  } catch (err) {
    console.error(`sim-observador: mensagem inválida: ${err.message}`);
  }
});

let ultimo = inicio;
setInterval(() => {
  const agora = Date.now();
  const hora = horaAcores(new Date(agora));
  for (const s of sensores) {
    // Paused: the level freezes but readings keep flowing, so pausing raises no "sem comunicação" alert.
    if (!controlo.pausado) {
      s.nivel = proximoNivel(s.nivel, taxaAtual(controlo.zonas[s.zona], hora, s.taxa_pct_h), agora - ultimo, controlo.speed);
    }
    if (!controlo.silente(s)) publicar(s, agora);
  }
  ultimo = agora;
}, intervalMs);

console.log(`${sensores.length} sensores, intervalo ${intervalMs} ms, SPEED ${speed}`);

// Dashboard only with a password: Basic auth is the only protection (HTTPS comes from the proxy in front).
const httpPort = Number(env.SIM_HTTP_PORT || 8090);
if (env.SIM_ADMIN_PASSWORD) {
  const pagina = readFileSync(new URL('./painel.html', import.meta.url), 'utf8');
  criarServidor({ controlo, password: env.SIM_ADMIN_PASSWORD, pagina, apiUrl: env.SIM_API_URL, apiKey: env.SIM_PARCEIRO_API_KEY })
    // Without a handler, a taken port would crash the process and stop the sensors too.
    .on('error', (err) => console.error(`painel do simulador desligado: ${err.message}`))
    .listen(httpPort, () => console.log(`painel do simulador na porta ${httpPort}`));
} else {
  console.warn('SIM_ADMIN_PASSWORD vazio: painel do simulador desligado');
}
