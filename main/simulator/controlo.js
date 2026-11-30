// Live control of the simulator (KAN-71): global state and commands, free of MQTT and HTTP so it can be tested alone.
import { horaAcores, silencioso, taxaAtual } from './sim.js';

const numero = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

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
        taxa_pct_h: (v) => v !== null && !numero(v, 0, Infinity) && 'tem de ser um número ≥ 0 ou null',
        silenciado: (v) => typeof v !== 'boolean' && 'tem de ser true ou false',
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
