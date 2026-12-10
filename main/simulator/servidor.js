// HTTP control API and dashboard for the simulator (KAN-71). node:http only; every route needs Basic auth.
import { createHash, timingSafeEqual } from 'node:crypto';
import http from 'node:http';

const resumo = (texto) => createHash('sha256').update(texto).digest();

// Username is ignored; hashing both sides gives equal lengths for timingSafeEqual.
function autorizado(cabecalho, password) {
  const [tipo, valor] = (cabecalho || '').split(' ');
  if (tipo !== 'Basic' || !valor) return false;
  const dado = Buffer.from(valor, 'base64').toString();
  return timingSafeEqual(resumo(dado.slice(dado.indexOf(':') + 1)), resumo(password));
}

function responder(res, status, corpo) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(corpo));
}

const MAX_CORPO = 64 * 1024;

async function lerJson(req) {
  let texto = '';
  for await (const parte of req) {
    texto += parte;
    if (texto.length > MAX_CORPO) throw new Error('corpo demasiado grande');
  }
  return JSON.parse(texto);
}

// Each write route maps to one control command; the id/name comes from the path.
// A command returns { status, erro } on failure; on success `sucesso` shapes the reply (default: 200 with the state).
const estadoOk = (c) => [200, c.estado()];
const ROTAS = [
  ['PATCH', /^\/sensores\/([^/]+)$/, (c, id, corpo) => c.patchSensor(id, corpo), estadoOk],
  ['PATCH', /^\/global$/, (c, _, corpo) => c.patchGlobal(corpo), estadoOk],
  ['PUT', /^\/zonas\/([^/]+)$/, (c, nome, corpo) => c.putZona(nome, corpo), estadoOk],
  ['POST', /^\/(sensores)$/, (c, _, corpo) => c.adicionarSensor(corpo), (_, r) => [201, r.sensor]],
  ['DELETE', /^\/sensores\/([^/]+)$/, (c, id) => c.removerSensor(id), () => [204]],
];

const TIMEOUT_API_MS = 5000;

// All partner-API containers, flagged when one of this simulator's sensors feeds them; the key stays server-side (KAN-112, KAN-113).
async function contentoresDoSimulador({ controlo, apiUrl, apiKey, fetch }) {
  if (!apiKey) return { status: 503, corpo: { erro: 'Mapa indisponível: SIM_PARCEIRO_API_KEY em falta' } };
  if (!apiUrl) return { status: 503, corpo: { erro: 'Mapa indisponível: SIM_API_URL em falta' } };
  try {
    const r = await fetch(`${apiUrl.replace(/\/$/, '')}/exp/parceiro/contentores`, {
      headers: { 'X-API-Key': apiKey },
      signal: AbortSignal.timeout(TIMEOUT_API_MS),
    });
    if (!r.ok) return { status: 502, corpo: { erro: `Mapa indisponível: a API respondeu ${r.status}` } };
    const lista = await r.json();
    if (!Array.isArray(lista)) throw new Error('resposta inesperada');
    const meus = new Set(controlo.estado().sensores.map((s) => s.id));
    const corpo = lista.map(({ id, localizacao, sensor_id, zona, nivel_atual, limiar_aviso, limiar_critico }) => ({
      id, localizacao, sensor_id, zona, nivel_atual, limiar_aviso, limiar_critico, simulado: meus.has(sensor_id),
    }));
    return { status: 200, corpo };
  } catch {
    // The error text is not forwarded: it could echo request details.
    return { status: 502, corpo: { erro: 'Mapa indisponível: não foi possível obter os contentores da API' } };
  }
}

export function criarServidor({ controlo, password, pagina, apiUrl, apiKey, fetch = globalThis.fetch }) {
  return http.createServer(async (req, res) => {
    if (!autorizado(req.headers.authorization, password)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="simulador", charset="UTF-8"' });
      return res.end();
    }
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(pagina);
    }
    if (req.method === 'GET' && req.url === '/estado') return responder(res, 200, controlo.estado());
    if (req.method === 'GET' && req.url === '/contentores') {
      const { status, corpo } = await contentoresDoSimulador({ controlo, apiUrl, apiKey, fetch });
      return responder(res, status, corpo);
    }
    for (const [metodo, padrao, comando, sucesso] of ROTAS) {
      const m = req.method === metodo && req.url.match(padrao);
      if (!m) continue;
      let corpo;
      let alvo;
      try {
        alvo = m[1] && decodeURIComponent(m[1]);
        corpo = metodo === 'DELETE' ? undefined : await lerJson(req);
      } catch (err) {
        return responder(res, 400, { erro: `pedido inválido: ${err.message}` });
      }
      let resultado;
      try {
        resultado = await comando(controlo, alvo, corpo);
      } catch (err) {
        // The real error stays in the log: it could echo paths or credentials.
        console.error(`${req.method} ${req.url}: ${err.stack ?? err}`);
        return responder(res, 500, { erro: 'Erro interno do simulador' });
      }
      if (resultado?.erro) return responder(res, resultado.status, { erro: resultado.erro });
      const [status, resposta] = sucesso(controlo, resultado);
      if (resposta === undefined) {
        res.writeHead(status);
        return res.end();
      }
      return responder(res, status, resposta);
    }
    responder(res, 404, { erro: 'rota desconhecida' });
  });
}
