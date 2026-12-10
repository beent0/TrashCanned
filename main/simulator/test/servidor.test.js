import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { criarControlo } from '../controlo.js';
import { criarServidor } from '../servidor.js';
import { ZONAS_PADRAO } from '../sim.js';

const SENHA = 'segredo';
const auth = (senha) => ({ Authorization: `Basic ${Buffer.from(`qualquer:${senha}`).toString('base64')}` });
const publicados = [];
let servidor;
let base;

before(async () => {
  const controlo = criarControlo({
    sensores: [{ id: 'SNS-1', zona: 'turistica', nivel: 20 }],
    zonas: structuredClone(ZONAS_PADRAO),
    speed: 1,
    inicio: Date.now(),
    publicar: (s) => publicados.push(s.id),
  });
  servidor = criarServidor({ controlo, password: SENHA, pagina: '<h1>painel</h1>' });
  await new Promise((r) => servidor.listen(0, r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => servidor.close());

test('sem credenciais ou com a senha errada dá 401 e pede Basic auth', async () => {
  for (const headers of [{}, auth('errada')]) {
    const r = await fetch(`${base}/estado`, { headers });
    assert.equal(r.status, 401);
    assert.match(r.headers.get('www-authenticate'), /^Basic/);
  }
});

test('com a senha certa, GET /estado devolve o estado e GET / a página', async () => {
  const r = await fetch(`${base}/estado`, { headers: auth(SENHA) });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).sensores[0].id, 'SNS-1');
  const p = await fetch(`${base}/`, { headers: auth(SENHA) });
  assert.equal(p.status, 200);
  assert.match(p.headers.get('content-type'), /text\/html/);
  assert.equal(await p.text(), '<h1>painel</h1>');
});

const pedir = (metodo, caminho, corpo) =>
  fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { ...auth(SENHA), 'Content-Type': 'application/json' },
    body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
  });

test('PATCH /sensores/:id com nível devolve o estado novo e publica uma vez', async () => {
  publicados.length = 0;
  const r = await pedir('PATCH', '/sensores/SNS-1', { nivel: 90 });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).sensores[0].nivel, 90);
  assert.deepEqual(publicados, ['SNS-1']);
});

test('PATCH /global e PUT /zonas/:nome aplicam e devolvem o estado', async () => {
  const g = await pedir('PATCH', '/global', { pausado: true, speed: 30 });
  assert.equal(g.status, 200);
  assert.deepEqual(await g.json().then(({ pausado, speed }) => ({ pausado, speed })), { pausado: true, speed: 30 });
  const z = await pedir('PUT', '/zonas/residencial', { taxa_pct_h: 5, picos: [] });
  assert.equal(z.status, 200);
  assert.equal((await z.json()).zonas.residencial.taxa_pct_h, 5);
});

test('erros: 400 com mensagem, 404 para sensor, zona ou rota desconhecidos', async () => {
  const casos = [
    ['PATCH', '/sensores/SNS-1', { nivel: 200 }, 400],
    ['PATCH', '/sensores/SNS-1', '{nao é json', 400],
    ['PATCH', '/sensores/%E0%A4%A', { nivel: 1 }, 400],
    ['PATCH', '/sensores/NAO-EXISTE', { nivel: 1 }, 404],
    ['PUT', '/zonas/industrial', { taxa_pct_h: 1, picos: [] }, 404],
    ['DELETE', '/estado', undefined, 404],
  ];
  for (const [metodo, caminho, corpo, status] of casos) {
    const r = await pedir(metodo, caminho, corpo);
    assert.equal(r.status, status, `${metodo} ${caminho}`);
    assert.equal(typeof (await r.json()).erro, 'string');
  }
});

// GET /contentores (KAN-112): proxies the partner API, keeping only this simulator's containers.
const CHAVE = 'chave-secreta-parceiro';
const upstream = [
  { id: 'C-1', zona: 'z', localizacao: [37.7, -25.6], capacidade_l: 100, limiar_aviso: 70, limiar_critico: 90, sensor_id: 'SNS-1', nivel_atual: 5 },
  { id: 'C-2', zona: 'z', localizacao: [37.8, -25.7], capacidade_l: 100, limiar_aviso: 80, limiar_critico: 95, sensor_id: 'SNS-REAL' },
];

async function comMapa(opcoes, fn) {
  const controlo = criarControlo({
    sensores: [{ id: 'SNS-1', zona: 'turistica', nivel: 20 }],
    zonas: structuredClone(ZONAS_PADRAO),
    speed: 1,
    inicio: Date.now(),
    publicar: () => {},
  });
  const s = criarServidor({ controlo, password: SENHA, pagina: '', ...opcoes });
  await new Promise((r) => s.listen(0, r));
  try {
    return await fn(`http://127.0.0.1:${s.address().port}`);
  } finally {
    s.close();
  }
}

test('GET /contentores filtra pelos sensores do simulador, reduz campos e nunca devolve a chave', async () => {
  const pedidos = [];
  const fakeFetch = async (url, init) => {
    pedidos.push({ url, key: init.headers['X-API-Key'] });
    return new Response(JSON.stringify(upstream), { status: 200 });
  };
  await comMapa({ apiUrl: 'http://exp/api/v1', apiKey: CHAVE, fetch: fakeFetch }, async (b) => {
    const r = await fetch(`${b}/contentores`, { headers: auth(SENHA) });
    assert.equal(r.status, 200);
    const texto = await r.text();
    assert.deepEqual(JSON.parse(texto), [
      { id: 'C-1', localizacao: [37.7, -25.6], sensor_id: 'SNS-1', limiar_aviso: 70, limiar_critico: 90 },
    ]);
    assert.ok(!texto.includes(CHAVE));
  });
  assert.deepEqual(pedidos, [{ url: 'http://exp/api/v1/exp/parceiro/contentores', key: CHAVE }]);
});

test('GET /contentores exige autenticação', async () => {
  await comMapa({ apiUrl: 'http://exp', apiKey: CHAVE, fetch: async () => assert.fail('não devia chamar') }, async (b) => {
    assert.equal((await fetch(`${b}/contentores`)).status, 401);
  });
});

test('GET /contentores sem chave ou URL dá 503 com mensagem clara', async () => {
  await comMapa({ apiUrl: 'http://exp' }, async (b) => {
    const r = await fetch(`${b}/contentores`, { headers: auth(SENHA) });
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { erro: 'Mapa indisponível: SIM_PARCEIRO_API_KEY em falta' });
  });
  await comMapa({ apiKey: CHAVE }, async (b) => {
    const r = await fetch(`${b}/contentores`, { headers: auth(SENHA) });
    assert.equal(r.status, 503);
    const texto = await r.text();
    assert.match(texto, /SIM_API_URL em falta/);
    assert.ok(!texto.includes(CHAVE));
  });
});

test('GET /contentores dá 502 se a API falha, responde non-2xx ou envia lixo, sem expor a chave', async () => {
  const falhas = [
    async () => { throw new Error(`ligação recusada ${CHAVE}`); },
    async () => new Response('{}', { status: 401 }),
    async () => new Response('{"x":1}', { status: 200 }),
  ];
  for (const f of falhas) {
    await comMapa({ apiUrl: 'http://exp', apiKey: CHAVE, fetch: f }, async (b) => {
      const r = await fetch(`${b}/contentores`, { headers: auth(SENHA) });
      assert.equal(r.status, 502);
      const texto = await r.text();
      assert.match(texto, /Mapa indisponível: /);
      assert.ok(!texto.includes(CHAVE));
    });
  }
});
