import type { Ponto } from './simulador/posicaoNoTrajeto';

const distancia2 = (a: Ponto, b: Ponto) => (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;

// Splits the route line (depot → stops → depot) into one leg per stop plus the leg back
// to the depot. Each stop cuts the line at its nearest point after the previous cut (KAN-116).
export function dividirEmTrocos(linha: Ponto[], paragens: Ponto[]): Ponto[][] {
  if (linha.length === 0) return [];
  const trocos: Ponto[][] = [];
  let corte = 0;
  for (const paragem of paragens) {
    let melhor = corte;
    for (let j = corte + 1; j < linha.length; j++) {
      if (distancia2(linha[j], paragem) < distancia2(linha[melhor], paragem)) melhor = j;
    }
    trocos.push(linha.slice(corte, melhor + 1));
    corte = melhor;
  }
  trocos.push(linha.slice(corte));
  return trocos;
}
