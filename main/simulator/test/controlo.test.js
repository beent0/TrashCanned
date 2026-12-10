import assert from 'node:assert/strict';
import test from 'node:test';
import { BrokerIndisponivel, LoginRecusado, criarControlo } from '../controlo.js';
import { ZONAS_PADRAO } from '../sim.js';

// 12:00 UTC = 11h in the Azores (winter): inside the turistica peak (10-19), outside residencial peaks.
const AGORA = Date.parse('2026-11-23T12:00:00Z');

function novo({ publicados = [] } = {}) {
  const sensores = [
    { id: 'A', zona: 'turistica', nivel: 10.04 },
    { id: 'B', zona: 'residencial', nivel: 50, taxa_pct_h: 4, silencioso: { apos_min: 0, duracao_min: 5 } },
  ];
  const ctl = criarControlo({
    sensores,
    zonas: structuredClone(ZONAS_PADRAO),
    speed: 1,
    inicio: AGORA,
    agora: () => AGORA,
    publicar: (s) => publicados.push({ id: s.id, nivel: s.nivel }),
  });
  return { ctl, sensores, publicados };
}

test('estado mostra cada sensor com zona, nível, taxas e silêncio', () => {
  const { ctl } = novo();
  assert.deepEqual(ctl.estado(), {
    pausado: false,
    speed: 1,
    zonas: ZONAS_PADRAO,
    sensores: [
      { id: 'A', zona: 'turistica', nivel: 10, taxa_pct_h: null, taxa_atual: 7.5, silenciado: false, silencio_janela: false, origem: 'ambiente' },
      { id: 'B', zona: 'residencial', nivel: 50, taxa_pct_h: 4, taxa_atual: 4, silenciado: false, silencio_janela: true, origem: 'ambiente' },
    ],
  });
});

test('definir o nível publica logo, mas não se o sensor estiver em silêncio', () => {
  const { ctl, publicados } = novo();
  assert.equal(ctl.patchSensor('A', { nivel: 85 }), undefined);
  assert.equal(ctl.patchSensor('B', { nivel: 0 }), undefined);
  assert.deepEqual(publicados, [{ id: 'A', nivel: 85 }]);
  assert.deepEqual(ctl.estado().sensores.map((s) => s.nivel), [85, 0]);
});

test('mudar zona, taxa própria e silêncio manual de um sensor', () => {
  const { ctl, publicados } = novo();
  assert.equal(ctl.patchSensor('A', { zona: 'residencial', taxa_pct_h: 6, silenciado: true }), undefined);
  assert.deepEqual(ctl.estado().sensores[0], {
    id: 'A', zona: 'residencial', nivel: 10, taxa_pct_h: 6, taxa_atual: 6, silenciado: true, silencio_janela: false, origem: 'ambiente',
  });
  ctl.patchSensor('A', { nivel: 40 });
  assert.deepEqual(publicados, []);
  ctl.patchSensor('A', { taxa_pct_h: null, silenciado: false });
  assert.equal(ctl.estado().sensores[0].taxa_atual, 2);
  assert.equal(ctl.silente({ silenciado: false }), false);
});

test('sensor desconhecido dá 404', () => {
  const { ctl } = novo();
  assert.equal(ctl.patchSensor('X', { nivel: 1 }).status, 404);
});

test('patch inválido de sensor dá 400 e não muda nada', () => {
  const { ctl, publicados } = novo();
  const antes = ctl.estado();
  for (const body of [
    { nivel: 101 },
    { nivel: -1 },
    { nivel: '50' },
    { zona: 'industrial' },
    { taxa_pct_h: -1 },
    { silenciado: 'sim' },
    { nivel: 50, zona: 'industrial' },
    { cor: 'azul' },
    null,
  ]) {
    const r = ctl.patchSensor('A', body);
    assert.equal(r?.status, 400, JSON.stringify(body));
    assert.equal(typeof r.erro, 'string');
  }
  assert.deepEqual(ctl.estado(), antes);
  assert.deepEqual(publicados, []);
});

test('pausar e mudar SPEED; patch global inválido dá 400', () => {
  const { ctl } = novo();
  assert.equal(ctl.patchGlobal({ pausado: true, speed: 60 }), undefined);
  assert.equal(ctl.estado().pausado, true);
  assert.equal(ctl.speed, 60);
  for (const body of [{ speed: 0 }, { speed: 1001 }, { pausado: 1 }, { speed: 2, nivel: 3 }]) {
    assert.equal(ctl.patchGlobal(body)?.status, 400, JSON.stringify(body));
  }
  assert.equal(ctl.pausado, true);
  assert.equal(ctl.speed, 60);
});

test('substituir uma zona muda a taxa atual dos seus sensores', () => {
  const { ctl } = novo();
  assert.equal(ctl.putZona('turistica', { taxa_pct_h: 10, picos: [{ de: 11, ate: 12, fator: 3 }] }), undefined);
  assert.equal(ctl.estado().sensores[0].taxa_atual, 30);
  assert.equal(ctl.putZona('turistica', { taxa_pct_h: 1, picos: [] }), undefined);
  assert.equal(ctl.estado().sensores[0].taxa_atual, 1);
});

test('zona desconhecida dá 404; definição inválida dá 400 e não muda nada', () => {
  const { ctl } = novo();
  assert.equal(ctl.putZona('industrial', { taxa_pct_h: 1, picos: [] }).status, 404);
  const antes = structuredClone(ctl.zonas);
  for (const body of [
    { taxa_pct_h: 1 },
    { picos: [] },
    { taxa_pct_h: -1, picos: [] },
    { taxa_pct_h: 1, picos: [{ de: 12, ate: 10, fator: 2 }] },
    { taxa_pct_h: 1, picos: [{ de: 10, ate: 25, fator: 2 }] },
    { taxa_pct_h: 1, picos: [{ de: 9.5, ate: 12, fator: 2 }] },
    { taxa_pct_h: 1, picos: [{ de: 10, ate: 12, fator: 0 }] },
    { taxa_pct_h: 1, picos: 'manhã' },
    { taxa_pct_h: 1, picos: [], extra: true },
  ]) {
    assert.equal(ctl.putZona('turistica', body)?.status, 400, JSON.stringify(body));
  }
  assert.deepEqual(ctl.zonas, antes);
});

// Adding and removing sensors at runtime (KAN-113).
function comLigacao({ recusa, indisponivel } = {}) {
  const falha = { guardar: false };
  const guardados = [];
  const fechados = [];
  const ligados = [];
  const base = novo();
  const ctl = criarControlo({
    sensores: base.sensores,
    zonas: structuredClone(ZONAS_PADRAO),
    speed: 1,
    inicio: AGORA,
    agora: () => AGORA,
    publicar: () => {},
    ligarSensor: async (id, password) => {
      ligados.push({ id, password });
      if (recusa) throw new LoginRecusado(id);
      if (indisponivel) throw new BrokerIndisponivel();
      return { end: () => fechados.push(id) };
    },
    guardarSensores: (lista) => {
      if (falha.guardar) throw new Error('EACCES');
      guardados.push(lista);
    },
  });
  return { ctl, sensores: base.sensores, guardados, fechados, ligados, falha };
}

test('adicionar liga, junta o sensor à lista, guarda-o e não expõe a password', async () => {
  const { ctl, sensores, guardados, ligados } = comLigacao();
  const r = await ctl.adicionarSensor({ sensor_id: 'SNS-9', password: 'pw', zona: 'residencial', nivel: 42 });
  assert.equal(r.status, 201);
  assert.deepEqual(r.sensor, {
    id: 'SNS-9', zona: 'residencial', nivel: 42, taxa_pct_h: null, taxa_atual: 2, silenciado: false, silencio_janela: false, origem: 'adicionado',
  });
  assert.deepEqual(ligados, [{ id: 'SNS-9', password: 'pw' }]);
  assert.equal(sensores.length, 3);
  assert.deepEqual(guardados, [[{ sensor_id: 'SNS-9', password: 'pw', zona: 'residencial', taxa_pct_h: undefined }]]);
  assert.ok(!JSON.stringify(ctl.estado()).includes('pw'));
});

test('sem nível no corpo o sensor adicionado começa a 0', async () => {
  const { ctl, sensores } = comLigacao();
  await ctl.adicionarSensor({ sensor_id: 'SNS-9', password: 'pw', zona: 'turistica' });
  assert.equal(sensores.at(-1).nivel, 0);
});

test('password recusada: 422, o sensor não entra na lista e nada é guardado', async () => {
  const { ctl, sensores, guardados } = comLigacao({ recusa: true });
  assert.deepEqual(await ctl.adicionarSensor({ sensor_id: 'SNS-9', password: 'x', zona: 'turistica' }), {
    status: 422,
    erro: 'Password MQTT recusada para SNS-9',
  });
  assert.equal(sensores.length, 2);
  assert.deepEqual(guardados, []);
});

test('broker inalcançável: 503', async () => {
  const { ctl } = comLigacao({ indisponivel: true });
  const r = await ctl.adicionarSensor({ sensor_id: 'SNS-9', password: 'x', zona: 'turistica' });
  assert.equal(r.status, 503);
});

test('adicionar um sensor já simulado dá 409 sem ligar', async () => {
  const { ctl, ligados } = comLigacao();
  const r = await ctl.adicionarSensor({ sensor_id: 'A', password: 'x', zona: 'turistica' });
  assert.equal(r.status, 409);
  assert.deepEqual(ligados, []);
});

test('adicionar valida o corpo: campos em falta, zona desconhecida, nível fora do intervalo', async () => {
  const { ctl, ligados } = comLigacao();
  const maus = [
    [{ password: 'x', zona: 'turistica' }, /sensor_id/],
    [{ sensor_id: 'S', zona: 'turistica' }, /password/],
    [{ sensor_id: 'S', password: 'x' }, /zona/],
    [{ sensor_id: 'S', password: 'x', zona: 'industrial' }, /zona desconhecida "industrial"/],
    [{ sensor_id: 'S', password: 'x', zona: 'turistica', nivel: 101 }, /nivel/],
    [{ sensor_id: 'S', password: 'x', zona: 'turistica', extra: 1 }, /campo desconhecido: extra/],
    [[], /objeto/],
  ];
  for (const [corpo, padrao] of maus) {
    const r = await ctl.adicionarSensor(corpo);
    assert.equal(r.status, 400);
    assert.match(r.erro, padrao);
  }
  assert.deepEqual(ligados, []);
});

test('remover fecha o cliente, tira o sensor da lista e guarda', async () => {
  const { ctl, sensores, guardados, fechados } = comLigacao();
  await ctl.adicionarSensor({ sensor_id: 'SNS-9', password: 'pw', zona: 'turistica' });
  guardados.length = 0;
  assert.equal(ctl.removerSensor('SNS-9'), undefined);
  assert.deepEqual(fechados, ['SNS-9']);
  assert.deepEqual(sensores.map((s) => s.id), ['A', 'B']);
  assert.deepEqual(guardados, [[]]);
});

test('remover: 404 se desconhecido, 409 se veio do ambiente', () => {
  const { ctl, sensores, guardados } = comLigacao();
  assert.equal(ctl.removerSensor('NAO').status, 404);
  assert.equal(ctl.removerSensor('A').status, 409);
  assert.equal(sensores.length, 2);
  assert.deepEqual(guardados, []);
});

test('estado nunca inclui passwords, nem as dos sensores do ambiente', () => {
  const { ctl, sensores } = comLigacao();
  sensores[0].password = 'segredo-ambiente';
  assert.ok(!JSON.stringify(ctl.estado()).includes('segredo-ambiente'));
});

test('mudar a zona de um sensor adicionado guarda a lista de novo', async () => {
  const { ctl, guardados } = comLigacao();
  await ctl.adicionarSensor({ sensor_id: 'SNS-9', password: 'pw', zona: 'turistica' });
  guardados.length = 0;
  ctl.patchSensor('SNS-9', { zona: 'residencial' });
  assert.equal(guardados[0][0].zona, 'residencial');
});

test('falha ao guardar: adicionar, remover e alterar deixam a lista como estava; o cliente novo é fechado', async () => {
  const { ctl, sensores, fechados, falha } = comLigacao();
  falha.guardar = true;
  await assert.rejects(ctl.adicionarSensor({ sensor_id: 'SNS-9', password: 'pw', zona: 'turistica' }), /EACCES/);
  assert.deepEqual(sensores.map((s) => s.id), ['A', 'B']);
  assert.deepEqual(fechados, ['SNS-9']);
  falha.guardar = false;
  await ctl.adicionarSensor({ sensor_id: 'SNS-9', password: 'pw', zona: 'turistica' });
  fechados.length = 0;
  falha.guardar = true;
  assert.throws(() => ctl.removerSensor('SNS-9'), /EACCES/);
  assert.deepEqual(sensores.map((s) => s.id), ['A', 'B', 'SNS-9']);
  assert.deepEqual(fechados, []);
  assert.throws(() => ctl.patchSensor('SNS-9', { zona: 'residencial' }), /EACCES/);
  assert.equal(sensores.at(-1).zona, 'turistica');
});

test('restaurar junta os sensores guardados; um login recusado larga o sensor e guarda; inválidos e repetidos são ignorados', async () => {
  const { EventEmitter } = await import('node:events');
  const { ctl, sensores, guardados } = comLigacao();
  const clientes = [];
  const ligar = () => {
    const c = Object.assign(new EventEmitter(), { fechado: false, end() { this.fechado = true; } });
    clientes.push(c);
    return c;
  };
  const avisos = [];
  ctl.restaurarGuardados(
    [
      { sensor_id: 'R1', password: 'p1', zona: 'turistica', taxa_pct_h: 5 },
      { sensor_id: 'R2', password: 'p2', zona: 'residencial' },
      { sensor_id: 'A', password: 'p', zona: 'turistica' },
      { sensor_id: 'R3', password: 'p', zona: 'inexistente' },
    ],
    ligar,
    (m) => avisos.push(m),
  );
  assert.deepEqual(sensores.map((s) => s.id), ['A', 'B', 'R1', 'R2']);
  assert.equal(sensores[2].origem, 'adicionado');
  assert.equal(sensores[2].taxa_pct_h, 5);
  assert.equal(avisos.length, 2);
  clientes[0].emit('error', Object.assign(new Error('x'), { code: 3 })); // not a credentials refusal
  assert.equal(sensores.length, 4);
  clientes[0].emit('error', Object.assign(new Error('x'), { code: 0x86 }));
  assert.equal(clientes[0].fechado, true);
  assert.deepEqual(sensores.map((s) => s.id), ['A', 'B', 'R2']);
  assert.deepEqual(guardados.at(-1), [{ sensor_id: 'R2', password: 'p2', zona: 'residencial', taxa_pct_h: undefined }]);
  clientes[1].emit('connect');
  assert.equal(clientes[1].listenerCount('error'), 0);
});
