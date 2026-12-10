export type Coordenadas = [number, number];

export const CENTRO_PADRAO: Coordenadas = [37.7415, -25.67];

export function coordenadasValidas(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

export function arredondarCoordenada(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

// Form values are strings; empty must not count as 0.
export function centroInicial(lat: string, lon: string): { centro: Coordenadas; zoom: number; valido: boolean } {
  const a = lat.trim() === '' ? NaN : Number(lat);
  const b = lon.trim() === '' ? NaN : Number(lon);
  return coordenadasValidas(a, b)
    ? { centro: [a, b], zoom: 16, valido: true }
    : { centro: CENTRO_PADRAO, zoom: 14, valido: false };
}
