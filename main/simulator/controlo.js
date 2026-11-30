// Live control of the simulator (KAN-71): global state and commands, free of MQTT and of the HTTP server so it can be tested alone.
// Failures carry an HTTP-style status (400/404) only because that is the vocabulary the API answers with.
import { horaAcores, silencioso, taxaAtual } from './sim.js';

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

export function criarControlo({ sensores, zonas, speed, inicio, agora = Date.now, publicar }) {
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
      if ('zona' in body) s.zona = body.zona;
      if ('taxa_pct_h' in body) s.taxa_pct_h = body.taxa_pct_h ?? undefined;
      if ('silenciado' in body) s.silenciado = body.silenciado;
      if ('nivel' in body) {
        s.nivel = body.nivel;
        if (!ctl.silente(s)) publicar(s);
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
        sensores: sensores.map((s) => ({
          id: s.id,
          zona: s.zona,
          nivel: Number(s.nivel.toFixed(1)),
          taxa_pct_h: s.taxa_pct_h ?? null,
          taxa_atual: taxaAtual(ctl.zonas[s.zona], hora, s.taxa_pct_h),
          silenciado: Boolean(s.silenciado),
          silencio_janela: ctl.silenteJanela(s),
        })),
      };
    },
  };
  return ctl;
}
