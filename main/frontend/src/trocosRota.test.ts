import { describe, expect, it } from 'vitest';
import type { Ponto } from './simulador/posicaoNoTrajeto';
import { dividirEmTrocos } from './trocosRota';

describe('dividirEmTrocos', () => {
  const D: Ponto = [0, 0];
  const S1: Ponto = [0, 10];
  const S2: Ponto = [10, 10];

  it('linhas retas: um troço até cada paragem e o regresso ao depósito', () => {
    expect(dividirEmTrocos([D, S1, S2, D], [S1, S2])).toEqual([
      [D, S1],
      [S1, S2],
      [S2, D],
    ]);
  });

  it('trajeto pelas ruas: corta no ponto mais próximo de cada paragem', () => {
    const linha: Ponto[] = [D, [0, 5], [0, 9.9], [5, 10], [9.9, 10.1], [5, 5], D];
    expect(dividirEmTrocos(linha, [S1, S2])).toEqual([
      [D, [0, 5], [0, 9.9]],
      [[0, 9.9], [5, 10], [9.9, 10.1]],
      [[9.9, 10.1], [5, 5], D],
    ]);
  });

  it('procura cada paragem só depois do corte anterior', () => {
    // The line passes S1 before S2, but S1 is visited after S2: its cut must come after S2's.
    const linha: Ponto[] = [D, S1, S2, [0, 10.5], D];
    expect(dividirEmTrocos(linha, [S2, S1])).toEqual([
      [D, S1, S2],
      [S2, [0, 10.5]],
      [[0, 10.5], D],
    ]);
  });

  it('sem trajeto não há troços', () => {
    expect(dividirEmTrocos([], [S1])).toEqual([]);
  });
});
