// Fill model and helpers, kept free of MQTT so they can be tested without a broker.

// Base rate in percentage points per hour; peaks are [de, ate) in Azores local hours.
export const ZONAS_PADRAO = {
  turistica: { taxa_pct_h: 3, picos: [{ de: 10, ate: 19, fator: 2.5 }] },
  residencial: {
    taxa_pct_h: 2,
    picos: [
      { de: 7, ate: 9, fator: 1.5 },
      { de: 19, ate: 22, fator: 1.5 },
    ],
  },
};

const formatoHora = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Atlantic/Azores',
  hour: 'numeric',
  hourCycle: 'h23',
});

export const horaAcores = (data) => Number(formatoHora.format(data));

export function taxaAtual(zona, hora, taxaSensor) {
  const pico = zona.picos.find((p) => hora >= p.de && hora < p.ate);
  return (taxaSensor ?? zona.taxa_pct_h) * (pico?.fator ?? 1);
}

// Stops at 100 %: only a pickup (recolha.registada) empties the container.
export const proximoNivel = (nivel, taxaPctH, dtMs, speed) =>
  Math.min(100, nivel + taxaPctH * (dtMs / 3_600_000) * speed);

// Silent window in real minutes since start, not affected by SPEED.
export function silencioso(cfg, inicioMs, agoraMs) {
  if (!cfg) return false;
  const de = inicioMs + cfg.apos_min * 60_000;
  return agoraMs >= de && agoraMs < de + cfg.duracao_min * 60_000;
}

// Keeps the newest `max` readings while the broker is down.
export function guardar(buffer, item, max) {
  buffer.push(item);
  if (buffer.length > max) buffer.shift();
}

// Exponential backoff 1 s .. 60 s with equal jitter.
export function atrasoReligacao(tentativa) {
  const teto = Math.min(60_000, 1000 * 2 ** tentativa);
  return teto / 2 + Math.random() * (teto / 2);
}

// MQTT.js only retries at a fixed period, so reconnection is driven here; an ended client (remove, timeout, refusal) must never come back.
export function religarComAtraso(client, { atraso = atrasoReligacao, agendar = setTimeout, cancelar = clearTimeout } = {}) {
  let tentativa = 0;
  let timer;
  client.on('connect', () => {
    tentativa = 0;
  });
  client.on('close', () => {
    if (client.disconnecting || timer) return;
    timer = agendar(() => {
      timer = undefined;
      // reconnect() resets disconnecting, so the check must happen before it.
      if (!client.disconnecting) client.reconnect();
    }, atraso(tentativa++));
  });
  client.on('end', () => {
    cancelar(timer);
    timer = undefined;
  });
}

// Sensor list from the environment: SENSORS_JSON, or SNS-SIM-001..N with alternating zones sharing SENSOR_PASSWORD.
export function sensoresDaConfig(env, zonas) {
  const configs = env.SENSORS_JSON
    ? JSON.parse(env.SENSORS_JSON)
    : Array.from({ length: Number(env.SENSORS || 3) }, (_, i) => ({
        id: `SNS-SIM-${String(i + 1).padStart(3, '0')}`,
        zona: i % 2 === 0 ? 'turistica' : 'residencial',
        password: env.SENSOR_PASSWORD,
      }));
  for (const c of configs) {
    if (!c.id) throw new Error('SENSORS_JSON: sensor sem id');
    if (!zonas[c.zona]) throw new Error(`${c.id}: zona desconhecida "${c.zona}"`);
  }
  return configs;
}

// CONNACK refusals for credentials: v3 return codes 4 (bad user/password) and 5 (not authorized), v5 reason codes 0x86 and 0x87.
export const recusadoPorCredenciais = (err) => [4, 5, 0x86, 0x87].includes(err?.code);
