// Broker security (KAN-56, decisions doc §1): listeners, authentication and the dynamic-security ACL matrix.
// Needs the compose broker after mosquitto-init; skipped until BROKER_URL is set (see the README).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import mqtt from 'mqtt';

const env = process.env;
const NAO_AUTORIZADO = 0x87;
const skip = !env.BROKER_URL && 'BROKER_URL não definida (KAN-56)';

const servicos = {
  'svc-core': env.MQTT_SVC_CORE_PASSWORD,
  'svc-monitorizacao': env.MQTT_SVC_MONITORIZACAO_PASSWORD,
  'svc-experience': env.MQTT_SVC_EXPERIENCE_PASSWORD,
};

const base = { protocolVersion: 5, reconnectPeriod: 0, connectTimeout: 5000 };
const opcoesTls = (extra) => ({ ...base, ca: env.BROKER_CA && readFileSync(env.BROKER_CA), ...extra });

const servico = (nome) =>
  mqtt.connectAsync(env.BROKER_URL, { ...base, clientId: `${nome}-${randomUUID()}`, username: nome, password: servicos[nome] });
// Only SNS-SIM-003: nfr34.test.js runs in parallel as SNS-SIM-001/002, and a second connection with the same
// client id would take over (disconnect) the other test's session.
const sensor = (id, clientId = id) =>
  mqtt.connectAsync(env.BROKER_TLS_URL, opcoesTls({ clientId, username: id, password: env.MQTT_SENSOR_PASSWORD }));
// Like the simulator: the observer connects on 8883 as the sensors do (KAN-48).
const observador = () =>
  mqtt.connectAsync(
    env.BROKER_TLS_URL,
    opcoesTls({ clientId: `sim-observador-${randomUUID()}`, username: 'sim-observador', password: env.MQTT_OBSERVER_PASSWORD }),
  );

async function comCliente(ligacao, fn) {
  const client = await ligacao;
  try {
    await fn(client);
  } finally {
    await client.endAsync();
  }
}

const publica = (client, topico) => client.publishAsync(topico, '{}', { qos: 1 });
const recusaPublicar = (client, topico) =>
  assert.rejects(publica(client, topico), (err) => err.code === NAO_AUTORIZADO, `publicar em ${topico}`);
const podeSubscrever = async (client, filtro) => {
  const [{ qos }] = await client.subscribeAsync(filtro, { qos: 1 });
  assert.equal(qos, 1, `subscrever ${filtro}`);
};
// MQTT.js rejects the subscribe when the SUBACK refuses every filter.
const recusaSubscrever = (client, filtro) =>
  assert.rejects(
    client.subscribeAsync(filtro, { qos: 1 }),
    (err) => err.packet?.granted?.[0] === NAO_AUTORIZADO,
    `subscrever ${filtro}`,
  );

describe('broker (KAN-56)', { skip }, () => {
  test('recusa ligações anónimas nas duas portas', async () => {
    await assert.rejects(mqtt.connectAsync(env.BROKER_URL, base));
    await assert.rejects(mqtt.connectAsync(env.BROKER_TLS_URL, opcoesTls()));
  });

  test('8883 não é aceite por um cliente que confia noutra CA', async () => {
    const outraCa = readFileSync(new URL('./fixtures/outra-ca.crt', import.meta.url));
    await assert.rejects(
      mqtt.connectAsync(env.BROKER_TLS_URL, { ...base, ca: outraCa, username: 'SNS-SIM-003', password: env.MQTT_SENSOR_PASSWORD }),
      /unable to (get|verify)|self-signed/i,
    );
  });

  test('sensor não se liga com o client id de outro sensor', async () => {
    await assert.rejects(sensor('SNS-SIM-003', 'SNS-SIM-002'));
  });

  test('sensor não subscreve nada', () =>
    comCliente(sensor('SNS-SIM-003'), (c) => recusaSubscrever(c, 'eventos/recolha/registada')));

  test('leitura de um sensor chega à Monitorização pela subscrição partilhada', () =>
    comCliente(servico('svc-monitorizacao'), async (mon) => {
      await podeSubscrever(mon, '$share/monitorizacao/sensores/+/leitura');
      // nfr34.test.js publishes as SNS-SIM-001/002 in parallel into the same group: wait for this sensor's reading.
      const topico = 'sensores/SNS-SIM-003/leitura';
      const recebida = new Promise((resolve) => mon.on('message', (t) => t === topico && resolve()));
      await comCliente(sensor('SNS-SIM-003'), (s) => publica(s, topico));
      await recebida;
    }));

  test('svc-core publica eventos do Inventário, Rotas e Utilizadores e controla o dynamic security', () =>
    comCliente(servico('svc-core'), async (c) => {
      await publica(c, 'eventos/contentor/atualizado');
      await publica(c, 'eventos/recolha/registada');
      await publica(c, 'eventos/rota/gerada');
      await publica(c, 'eventos/utilizador/atualizado');
      await podeSubscrever(c, '$CONTROL/dynamic-security/v1/response');
      await publica(c, '$CONTROL/dynamic-security/v1');
      await recusaPublicar(c, 'eventos/nivel/atualizado');
      await recusaPublicar(c, 'sensores/SNS-SIM-003/leitura');
      await recusaSubscrever(c, 'eventos/alerta/#');
    }));

  test('svc-monitorizacao publica níveis, alertas e erros e só subscreve pelo grupo monitorizacao', () =>
    comCliente(servico('svc-monitorizacao'), async (c) => {
      await publica(c, 'eventos/nivel/atualizado');
      await publica(c, 'eventos/alerta/criado');
      await publica(c, 'erros/leituras');
      await podeSubscrever(c, '$share/monitorizacao/eventos/contentor/#');
      await podeSubscrever(c, '$share/monitorizacao/eventos/recolha/registada');
      await recusaPublicar(c, 'eventos/rota/gerada');
      await recusaPublicar(c, '$CONTROL/dynamic-security/v1');
      await recusaSubscrever(c, 'sensores/+/leitura');
      await recusaSubscrever(c, '$share/outro/sensores/+/leitura');
    }));

  test('svc-experience só subscreve os eventos que envia aos browsers ou usa para revogação', () =>
    comCliente(servico('svc-experience'), async (c) => {
      for (const filtro of [
        'eventos/recolha/registada',
        'eventos/nivel/atualizado',
        'eventos/alerta/#',
        'eventos/rota/#',
        'eventos/utilizador/atualizado',
      ]) {
        await podeSubscrever(c, filtro);
      }
      await recusaPublicar(c, 'eventos/alerta/criado');
      await recusaPublicar(c, '$CONTROL/dynamic-security/v1');
      await recusaSubscrever(c, 'sensores/+/leitura');
      await recusaSubscrever(c, '$SYS/#');
    }));

  test('sim-observador liga-se por TLS e só subscreve recolhas registadas', () =>
    comCliente(observador(), async (c) => {
      await podeSubscrever(c, 'eventos/recolha/registada');
      await recusaSubscrever(c, 'eventos/alerta/#');
      await recusaPublicar(c, 'eventos/recolha/registada');
    }));
});
