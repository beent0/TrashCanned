import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { LoginRecusado, criarControlo } from '../controlo.js';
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
  { id: 'C-2', zona: 'z', localizacao: [37.8, -25.7], capacidade_l: 100, limiar_aviso: 80, limiar_critico: 95, sensor_id: 'SNS-REAL', nivel_atual: 12 },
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

test('GET /contentores devolve todos, marca os simulados e nunca devolve a chave', async () => {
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
      { id: 'C-1', localizacao: [37.7, -25.6], sensor_id: 'SNS-1', zona: 'z', nivel_atual: 5, limiar_aviso: 70, limiar_critico: 90, simulado: true },
      { id: 'C-2', localizacao: [37.8, -25.7], sensor_id: 'SNS-REAL', zona: 'z', nivel_atual: 12, limiar_aviso: 80, limiar_critico: 95, simulado: false },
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

// POST /sensores and DELETE /sensores/:id (KAN-113).
async function comLigacao(fn, { recusa = false } = {}) {
  const sensores = [{ id: 'SNS-1', zona: 'turistica', nivel: 20, password: 'ambiente-pw' }];
  const controlo = criarControlo({
    sensores,
    zonas: structuredClone(ZONAS_PADRAO),
    speed: 1,
    inicio: Date.now(),
    publicar: () => {},
    ligarSensor: async (id) => {
      if (recusa) throw new LoginRecusado(id);
      return { end() {} };
    },
    guardarSensores: () => {},
  });
  const s = criarServidor({ controlo, password: SENHA, pagina: '' });
  await new Promise((r) => s.listen(0, r));
  try {
    return await fn(`http://127.0.0.1:${s.address().port}`);
  } finally {
    s.close();
  }
}
const enviar = (b, metodo, caminho, corpo, headers = auth(SENHA)) =>
  fetch(`${b}${caminho}`, { method: metodo, headers: { ...headers, 'Content-Type': 'application/json' }, body: corpo && JSON.stringify(corpo) });
const NOVO = { sensor_id: 'SNS-9', password: 'pw-secreta', zona: 'residencial', nivel: 30 };

test('POST e DELETE /sensores exigem autenticação', async () => {
  await comLigacao(async (b) => {
    assert.equal((await enviar(b, 'POST', '/sensores', NOVO, {})).status, 401);
    assert.equal((await enviar(b, 'DELETE', '/sensores/SNS-1', undefined, {})).status, 401);
  });
});

test('POST /sensores dá 201 com o sensor sem password; DELETE dá 204', async () => {
  await comLigacao(async (b) => {
    const r = await enviar(b, 'POST', '/sensores', NOVO);
    assert.equal(r.status, 201);
    const texto = await r.text();
    assert.equal(JSON.parse(texto).id, 'SNS-9');
    assert.ok(!texto.includes('pw-secreta'));
    const estado = await (await fetch(`${b}/estado`, { headers: auth(SENHA) })).text();
    assert.ok(!estado.includes('pw-secreta') && !estado.includes('ambiente-pw'));
    const d = await enviar(b, 'DELETE', '/sensores/SNS-9');
    assert.equal(d.status, 204);
    assert.equal(await d.text(), '');
  });
});

test('POST /sensores: 400 inválido, 409 duplicado, sem password nas respostas', async () => {
  await comLigacao(async (b) => {
    const mau = await enviar(b, 'POST', '/sensores', { ...NOVO, zona: 'industrial' });
    assert.equal(mau.status, 400);
    assert.match((await mau.json()).erro, /zona desconhecida/);
    const json = await enviar(b, 'POST', '/sensores', '{x');
    assert.equal(json.status, 400);
    const dup = await enviar(b, 'POST', '/sensores', { ...NOVO, sensor_id: 'SNS-1' });
    assert.equal(dup.status, 409);
    assert.ok(!(await dup.text()).includes('pw-secreta'));
  });
});

test('POST /sensores: 422 com a mensagem quando o broker recusa a password', async () => {
  await comLigacao(
    async (b) => {
      const r = await enviar(b, 'POST', '/sensores', NOVO);
      assert.equal(r.status, 422);
      const texto = await r.text();
      assert.deepEqual(JSON.parse(texto), { erro: 'Password MQTT recusada para SNS-9' });
      assert.ok(!texto.includes('pw-secreta'));
    },
    { recusa: true },
  );
});

test('DELETE /sensores/:id: 404 desconhecido, 409 sensor do ambiente', async () => {
  await comLigacao(async (b) => {
    assert.equal((await enviar(b, 'DELETE', '/sensores/NAO')).status, 404);
    const r = await enviar(b, 'DELETE', '/sensores/SNS-1');
    assert.equal(r.status, 409);
    assert.equal(typeof (await r.json()).erro, 'string');
  });
});

test('um comando que lança dá 500 genérico, sem expor o erro, e o servidor continua', async () => {
  const controlo = criarControlo({
    sensores: [],
    zonas: structuredClone(ZONAS_PADRAO),
    speed: 1,
    inicio: Date.now(),
    publicar: () => {},
    ligarSensor: async () => ({ end() {} }),
    guardarSensores: () => {
      throw new Error('EACCES /data/segredo');
    },
  });
  const s = criarServidor({ controlo, password: SENHA, pagina: '' });
  await new Promise((r) => s.listen(0, r));
  const erro = console.error;
  console.error = () => {};
  try {
    const b = `http://127.0.0.1:${s.address().port}`;
    const r = await enviar(b, 'POST', '/sensores', NOVO);
    assert.equal(r.status, 500);
    const texto = await r.text();
    assert.deepEqual(JSON.parse(texto), { erro: 'Erro interno do simulador' });
    assert.ok(!texto.includes('EACCES'));
    assert.equal((await fetch(`${b}/estado`, { headers: auth(SENHA) })).status, 200);
  } finally {
    console.error = erro;
    s.close();
  }
});
