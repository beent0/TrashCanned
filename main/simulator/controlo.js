// Live control of the simulator (KAN-71): global state and commands, free of MQTT and of the HTTP server so it can be tested alone.
// Failures carry an HTTP-style status (400/404/409/422/503; the HTTP layer adds 201/204) only because that is the vocabulary the API answers with.
import { horaAcores, recusadoPorCredenciais, silencioso, taxaAtual } from './sim.js';

const numero = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const positivo = (v) => numero(v, 0, Infinity) && v > 0;
const hora = (v) => Number.isInteger(v) && v >= 0 && v <= 24;
const picoValido = (p) => hora(p?.de) && hora(p?.ate) && p.de < p.ate && positivo(p.fator);

// Field rules: each returns an error message, or false when the value is valid.
const booleano = (v) => typeof v !== 'boolean' && 'tem de ser true ou false';
const taxa = (v) => !numero(v, 0, Infinity) && 'tem de ser um número ≥ 0';

// Checks every field before anything is applied, so a rejected patch changes nothing. Returns the error message or undefined.
function validar(body, regras) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'o corpo tem de ser um objeto JSON';
  for (const [campo, valor] of Object.entries(body)) {
    if (!regras[campo]) return `campo desconhecido: ${campo}`;
    const erro = regras[campo](valor);
    if (erro) return `${campo}: ${erro}`;
  }
}

// Thrown by ligarSensor so the command can tell a refused login from other failures without knowing MQTT.
export class LoginRecusado extends Error {
  constructor(id) {
    super(`Password MQTT recusada para ${id}`);
  }
}
export class BrokerIndisponivel extends Error {
  constructor() {
    super('Broker MQTT inalcançável: tente novamente dentro de instantes');
  }
}

// Sensors from SENSORS/SENSORS_JSON have no origem; only added ones can be removed.
const adicionado = (s) => s.origem === 'adicionado';

// The one place that builds an added sensor and maps it to and from the persisted shape.
const novoAdicionado = ({ id, zona, password, nivel, taxa_pct_h, client }) => ({ id, zona, password, taxa_pct_h, nivel, buffer: [], client, origem: 'adicionado' });
const persistido = (s) => ({ sensor_id: s.id, password: s.password, zona: s.zona, taxa_pct_h: s.taxa_pct_h });
const deGuardado = (c, extra) => novoAdicionado({ id: c.sensor_id, zona: c.zona, password: c.password, taxa_pct_h: c.taxa_pct_h, ...extra });

export function criarControlo({
  sensores,
  zonas,
  speed,
  inicio,
  agora = Date.now,
  publicar,
  ligarSensor = async () => {
    throw new Error('ligarSensor não configurado');
  },
  guardarSensores = () => {},
}) {
  const emAdicao = new Set(); // ids being connected, so two concurrent adds cannot both pass the duplicate check
  // Saves the given would-be list of added sensors; callers save before changing anything, so a failure leaves state untouched.
  const guardarAdicionados = (lista = sensores.filter(adicionado)) => guardarSensores(lista.map(persistido));
  const resumo = (s, hora) => ({
    id: s.id,
    zona: s.zona,
    nivel: Number(s.nivel.toFixed(1)),
    taxa_pct_h: s.taxa_pct_h ?? null,
    taxa_atual: taxaAtual(ctl.zonas[s.zona], hora, s.taxa_pct_h),
    silenciado: Boolean(s.silenciado),
    silencio_janela: ctl.silenteJanela(s),
    origem: s.origem ?? 'ambiente',
  });
  const ctl = {
    pausado: false,
    speed,
    zonas,

    silenteJanela: (s) => silencioso(s.silencioso, inicio, agora()),
    silente: (s) => Boolean(s.silenciado) || ctl.silenteJanela(s),

    // Returns undefined on success, or { status, erro } with an HTTP-style status and a Portuguese message.
    patchSensor(id, body) {
      const s = sensores.find((x) => x.id === id);
      if (!s) return { status: 404, erro: `sensor desconhecido: ${id}` };
      const erro = validar(body, {
        nivel: (v) => !numero(v, 0, 100) && 'tem de ser um número entre 0 e 100',
        zona: (v) => !Object.hasOwn(ctl.zonas, v) && `zona desconhecida "${v}"`,
        taxa_pct_h: (v) => v !== null && taxa(v) && 'tem de ser um número ≥ 0 ou null',
        silenciado: booleano,
      });
      if (erro) return { status: 400, erro };
      if (adicionado(s) && ('zona' in body || 'taxa_pct_h' in body)) {
        const novo = { ...s, ...('zona' in body && { zona: body.zona }), ...('taxa_pct_h' in body && { taxa_pct_h: body.taxa_pct_h ?? undefined }) };
        guardarAdicionados(sensores.filter(adicionado).map((x) => (x === s ? novo : x)));
      }
      if ('zona' in body) s.zona = body.zona;
      if ('taxa_pct_h' in body) s.taxa_pct_h = body.taxa_pct_h ?? undefined;
      if ('silenciado' in body) s.silenciado = body.silenciado;
      if ('nivel' in body) {
        s.nivel = body.nivel;
        if (!ctl.silente(s)) publicar(s);
      }
    },

    // Resolves to { status: 201, sensor } or { status, erro }. The sensor joins only once its MQTT login is accepted.
    async adicionarSensor(body) {
      const erro = validar(body, {
        sensor_id: (v) => !(typeof v === 'string' && v.trim()) && 'tem de ser um texto não vazio',
        password: (v) => !(typeof v === 'string' && v) && 'tem de ser um texto não vazio',
        zona: (v) => !Object.hasOwn(ctl.zonas, v) && `zona desconhecida "${v}"`,
        nivel: (v) => !numero(v, 0, 100) && 'tem de ser um número entre 0 e 100',
      }) ?? ['sensor_id', 'password', 'zona'].map((c) => (c in body ? undefined : `${c} é obrigatório`)).find(Boolean);
      if (erro) return { status: 400, erro };
      const { sensor_id: id, password, zona, nivel = 0 } = body;
      if (sensores.some((s) => s.id === id) || emAdicao.has(id)) return { status: 409, erro: `sensor já simulado: ${id}` };
      emAdicao.add(id);
      try {
        const client = await ligarSensor(id, password);
        const s = novoAdicionado({ id, zona, password, nivel, client });
        try {
          guardarAdicionados([...sensores.filter(adicionado), s]);
        } catch (err) {
          client.end(true);
          throw err;
        }
        sensores.push(s);
        return { status: 201, sensor: resumo(s, horaAcores(new Date(agora()))) };
      } catch (err) {
        if (err instanceof LoginRecusado) return { status: 422, erro: err.message };
        if (err instanceof BrokerIndisponivel) return { status: 503, erro: err.message };
        throw err;
      } finally {
        emAdicao.delete(id);
      }
    },

    removerSensor(id) {
      const i = sensores.findIndex((x) => x.id === id);
      if (i < 0) return { status: 404, erro: `sensor desconhecido: ${id}` };
      if (!adicionado(sensores[i])) return { status: 409, erro: `${id} vem da configuração do ambiente e não pode ser removido` };
      guardarAdicionados(sensores.filter((x) => adicionado(x) && x !== sensores[i]));
      sensores[i].client.end(true);
      sensores.splice(i, 1);
    },

    // Saved sensors join at once and keep retrying while the broker is down; only a refused login drops one.
    restaurarGuardados(lista, ligar, erro = console.error) {
      for (const c of lista) {
        if (!c?.sensor_id || !Object.hasOwn(ctl.zonas, c.zona) || sensores.some((x) => x.id === c.sensor_id)) {
          erro(`sensor guardado ignorado: ${JSON.stringify(c?.sensor_id)}`);
          continue;
        }
        const client = ligar(c.sensor_id, c.password);
        const s = deGuardado(c, { nivel: Math.random() * 50, client });
        sensores.push(s);
        const recusado = (err) => {
          if (!recusadoPorCredenciais(err)) return;
          client.end(true);
          const i = sensores.indexOf(s);
          if (i >= 0) sensores.splice(i, 1);
          try {
            guardarAdicionados();
          } catch (e) {
            erro(`${s.id}: não foi possível guardar a lista: ${e.message}`);
          }
          erro(`${s.id}: password MQTT recusada, sensor removido dos guardados`);
        };
        client.once('connect', () => client.off('error', recusado));
        client.on('error', recusado);
      }
    },

    patchGlobal(body) {
      const erro = validar(body, {
        pausado: booleano,
        speed: (v) => !(positivo(v) && v <= 1000) && 'tem de ser um número > 0 e ≤ 1000',
      });
      if (erro) return { status: 400, erro };
      Object.assign(ctl, body);
    },

    putZona(nome, body) {
      if (!Object.hasOwn(ctl.zonas, nome)) return { status: 404, erro: `zona desconhecida: ${nome}` };
      const erro =
        validar(body, {
          taxa_pct_h: taxa,
          picos: (v) =>
            !(Array.isArray(v) && v.every(picoValido)) &&
            'tem de ser uma lista de {de, ate, fator} com horas inteiras 0-24, de < ate e fator > 0',
        }) ?? (!('taxa_pct_h' in body && 'picos' in body) ? 'taxa_pct_h e picos são obrigatórios' : undefined);
      if (erro) return { status: 400, erro };
      ctl.zonas[nome] = { taxa_pct_h: body.taxa_pct_h, picos: body.picos.map(({ de, ate, fator }) => ({ de, ate, fator })) };
    },

    estado() {
      const hora = horaAcores(new Date(agora()));
      return {
        pausado: ctl.pausado,
        speed: ctl.speed,
        zonas: ctl.zonas,
        sensores: sensores.map((s) => resumo(s, hora)),
      };
    },
  };
  return ctl;
}
