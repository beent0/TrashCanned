import assert from 'node:assert/strict';
import test from 'node:test';
import { criarControlo } from '../controlo.js';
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
      { id: 'A', zona: 'turistica', nivel: 10, taxa_pct_h: null, taxa_atual: 7.5, silenciado: false, silencio_janela: false },
      { id: 'B', zona: 'residencial', nivel: 50, taxa_pct_h: 4, taxa_atual: 4, silenciado: false, silencio_janela: true },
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
    id: 'A', zona: 'residencial', nivel: 10, taxa_pct_h: 6, taxa_atual: 6, silenciado: true, silencio_janela: false,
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
