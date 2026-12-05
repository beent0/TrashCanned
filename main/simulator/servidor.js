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
const ROTAS = [
  ['PATCH', /^\/sensores\/([^/]+)$/, (c, id, corpo) => c.patchSensor(id, corpo)],
  ['PATCH', /^\/global$/, (c, _, corpo) => c.patchGlobal(corpo)],
  ['PUT', /^\/zonas\/([^/]+)$/, (c, nome, corpo) => c.putZona(nome, corpo)],
];

export function criarServidor({ controlo, password, pagina }) {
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
    for (const [metodo, padrao, comando] of ROTAS) {
      const m = req.method === metodo && req.url.match(padrao);
      if (!m) continue;
      let corpo;
      let alvo;
      try {
        alvo = m[1] && decodeURIComponent(m[1]);
        corpo = await lerJson(req);
      } catch (err) {
        return responder(res, 400, { erro: `pedido inválido: ${err.message}` });
      }
      const falha = comando(controlo, alvo, corpo);
      return falha ? responder(res, falha.status, { erro: falha.erro }) : responder(res, 200, controlo.estado());
    }
    responder(res, 404, { erro: 'rota desconhecida' });
  });
}
