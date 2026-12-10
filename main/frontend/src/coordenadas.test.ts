import { describe, expect, it } from 'vitest';
import { arredondarCoordenada, centroInicial, coordenadasValidas } from './coordenadas';

describe('coordenadasValidas', () => {
  it('aceita limites e rejeita fora de gama ou não finitos', () => {
    expect(coordenadasValidas(90, 180)).toBe(true);
    expect(coordenadasValidas(-90, -180)).toBe(true);
    expect(coordenadasValidas(90.1, 0)).toBe(false);
    expect(coordenadasValidas(0, -180.1)).toBe(false);
    expect(coordenadasValidas(NaN, 0)).toBe(false);
    expect(coordenadasValidas(0, Infinity)).toBe(false);
  });
});

describe('arredondarCoordenada', () => {
  it('arredonda a 6 casas decimais', () => {
    expect(arredondarCoordenada(37.74151234567)).toBe(37.741512);
    expect(arredondarCoordenada(-25.6700004)).toBe(-25.67);
  });
});

describe('centroInicial', () => {
  it('usa as coordenadas válidas com zoom 16', () => {
    expect(centroInicial('37.74', '-25.668')).toEqual({ centro: [37.74, -25.668], zoom: 16, valido: true });
  });
  it('cai em Ponta Delgada com zoom 14 se vazias ou inválidas', () => {
    const padrao = { centro: [37.7415, -25.67], zoom: 14, valido: false };
    expect(centroInicial('', '')).toEqual(padrao);
    expect(centroInicial('abc', '-25')).toEqual(padrao);
    expect(centroInicial('95', '-25')).toEqual(padrao);
  });
});
