export type Ponto = [number, number];

// shortcut: distance in raw lat/lng degrees, fine to pace a demo truck over a few km; use haversine if real distances ever matter.
const distancia = (a: Ponto, b: Ponto) => Math.hypot(b[0] - a[0], b[1] - a[1]);

export function posicaoNoTrajeto(pontos: Ponto[], fracao: number): Ponto {
  const total = pontos.slice(1).reduce((soma, p, i) => soma + distancia(pontos[i], p), 0);
  let falta = total * Math.min(1, Math.max(0, fracao));
  for (let i = 1; i < pontos.length; i++) {
    const [a, b] = [pontos[i - 1], pontos[i]];
    const d = distancia(a, b);
    if (falta <= d) {
      const t = d === 0 ? 0 : falta / d;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    falta -= d;
  }
  return pontos[pontos.length - 1];
}
