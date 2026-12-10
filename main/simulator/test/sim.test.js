import assert from 'node:assert/strict';
import test from 'node:test';
import { ZONAS_PADRAO, atrasoReligacao, guardar, horaAcores, proximoNivel, recusadoPorCredenciais, religarComAtraso, sensoresDaConfig, silencioso, taxaAtual } from '../sim.js';

const { turistica, residencial } = ZONAS_PADRAO;
const HORA = 3_600_000;

test('taxa aplica o pico da zona só dentro de [de, ate)', () => {
  assert.equal(taxaAtual(turistica, 9, undefined), 3);
  assert.equal(taxaAtual(turistica, 10, undefined), 7.5);
  assert.equal(taxaAtual(turistica, 19, undefined), 3);
  assert.equal(taxaAtual(residencial, 20, 4), 6);
});

test('nível sobe com a taxa e SPEED e para nos 100', () => {
  assert.equal(proximoNivel(10, 2, HORA, 1), 12);
  assert.equal(proximoNivel(10, 2, HORA / 60, 60), 12);
  assert.equal(proximoNivel(99, 2, HORA, 1), 100);
});

test('hora dos Açores (UTC-1 no inverno)', () => {
  assert.equal(horaAcores(new Date('2026-11-23T12:00:00Z')), 11);
});

test('janela de silêncio em minutos reais', () => {
  const cfg = { apos_min: 10, duracao_min: 5 };
  assert.equal(silencioso(cfg, 0, 9 * 60_000), false);
  assert.equal(silencioso(cfg, 0, 10 * 60_000), true);
  assert.equal(silencioso(cfg, 0, 15 * 60_000), false);
  assert.equal(silencioso(undefined, 0, 0), false);
});

test('buffer guarda só as leituras mais recentes', () => {
  const b = [];
  for (let i = 1; i <= 5; i++) guardar(b, i, 3);
  assert.deepEqual(b, [3, 4, 5]);
});

test('religação entre 0.5 s e 60 s', () => {
  assert.ok(atrasoReligacao(0) >= 500 && atrasoReligacao(0) <= 1000);
  assert.ok(atrasoReligacao(20) >= 30_000 && atrasoReligacao(20) <= 60_000);
});

test('sem SENSORS_JSON cria SNS-SIM-001..N com zonas alternadas e SENSOR_PASSWORD', () => {
  assert.deepEqual(sensoresDaConfig({ SENSORS: '3', SENSOR_PASSWORD: 'dev-sensor-pw' }, ZONAS_PADRAO), [
    { id: 'SNS-SIM-001', zona: 'turistica', password: 'dev-sensor-pw' },
    { id: 'SNS-SIM-002', zona: 'residencial', password: 'dev-sensor-pw' },
    { id: 'SNS-SIM-003', zona: 'turistica', password: 'dev-sensor-pw' },
  ]);
});

test('SENSORS_JSON tem precedência, com palavra-passe por sensor', () => {
  const sensores = [
    { id: 'SNS-A', password: 'pa', zona: 'turistica' },
    { id: 'SNS-B', password: 'pb', zona: 'residencial', taxa_pct_h: 4 },
  ];
  const env = { SENSORS_JSON: JSON.stringify(sensores), SENSORS: '5', SENSOR_PASSWORD: 'ignorada' };
  assert.deepEqual(sensoresDaConfig(env, ZONAS_PADRAO), sensores);
});

test('recusa sensor sem id ou com zona desconhecida', () => {
  const comJson = (sensores) => ({ SENSORS_JSON: JSON.stringify(sensores) });
  assert.throws(() => sensoresDaConfig(comJson([{ zona: 'turistica' }]), ZONAS_PADRAO), /sensor sem id/);
  assert.throws(
    () => sensoresDaConfig(comJson([{ id: 'SNS-A', zona: 'praia' }]), ZONAS_PADRAO),
    /SNS-A: zona desconhecida "praia"/,
  );
});

test('recusadoPorCredenciais reconhece os códigos CONNACK de login recusado, e só esses', () => {
  for (const code of [4, 5, 0x86, 0x87]) assert.equal(recusadoPorCredenciais({ code }), true);
  for (const code of [2, 0x80, 0x88, 'ECONNREFUSED', undefined]) assert.equal(recusadoPorCredenciais({ code }), false);
  assert.equal(recusadoPorCredenciais(undefined), false);
});

test('religarComAtraso: um cliente terminado nunca religa, nem com o temporizador pendente', async () => {
  const { EventEmitter } = await import('node:events');
  const novo = () => {
    const c = Object.assign(new EventEmitter(), { disconnecting: false, religacoes: 0, reconnect() { this.religacoes++; this.disconnecting = false; } });
    const pendentes = [];
    religarComAtraso(c, { atraso: () => 1, agendar: (f) => pendentes.push(f) - 1, cancelar: (i) => i !== undefined && (pendentes[i] = null) });
    return { c, pendentes };
  };
  const a = novo();
  a.c.emit('close');
  a.pendentes[0]();
  assert.equal(a.c.religacoes, 1);
  const b = novo();
  b.c.emit('close');
  b.c.disconnecting = true; // end() called while the timer is pending
  b.pendentes[0]();
  assert.equal(b.c.religacoes, 0);
  const d = novo();
  d.c.emit('close');
  d.c.emit('end');
  assert.equal(d.pendentes[0], null);
  const e = novo();
  e.c.disconnecting = true;
  e.c.emit('close');
  assert.equal(e.pendentes.length, 0);
});
