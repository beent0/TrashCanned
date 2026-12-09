import { describe, expect, it } from 'vitest';
import { posicaoNoTrajeto } from './posicaoNoTrajeto';

describe('posicaoNoTrajeto', () => {
  const linha: [number, number][] = [
    [0, 0],
    [0, 10],
  ];

  it('começa no primeiro ponto e acaba no último', () => {
    expect(posicaoNoTrajeto(linha, 0)).toEqual([0, 0]);
    expect(posicaoNoTrajeto(linha, 1)).toEqual([0, 10]);
  });

  it('interpola a meio de um segmento', () => {
    expect(posicaoNoTrajeto(linha, 0.25)).toEqual([0, 2.5]);
  });

  it('reparte a fração pelo comprimento, não pelo número de segmentos', () => {
    // 2 + 6 = 8 de comprimento: metade (4) fica 2 unidades dentro do segundo segmento.
    const desigual: [number, number][] = [
      [0, 0],
      [0, 2],
      [6, 2],
    ];
    expect(posicaoNoTrajeto(desigual, 0.5)).toEqual([2, 2]);
  });

  it('limita frações fora de 0–1 às pontas', () => {
    expect(posicaoNoTrajeto(linha, -0.5)).toEqual([0, 0]);
    expect(posicaoNoTrajeto(linha, 1.5)).toEqual([0, 10]);
  });

  it('com um só ponto devolve esse ponto', () => {
    expect(posicaoNoTrajeto([[37.7, -25.6]], 0.5)).toEqual([37.7, -25.6]);
  });
});
