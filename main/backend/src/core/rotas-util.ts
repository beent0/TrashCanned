// [latitude, longitude] in WGS84, as in the API.
export type Coordenadas = [number, number];

const RAIO_TERRA_KM = 6371;

const radianos = (graus: number) => (graus * Math.PI) / 180;

// Straight-line (great-circle) distance, used by the fallback when ORS is unavailable.
export function distanciaKm(a: Coordenadas, b: Coordenadas): number {
  const dLat = radianos(b[0] - a[0]);
  const dLng = radianos(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radianos(a[0])) *
      Math.cos(radianos(b[0])) *
      Math.sin(dLng / 2) ** 2;
  return 2 * RAIO_TERRA_KM * Math.asin(Math.sqrt(h));
}

// Straight-line length of the loop depot → stops in order → depot, in km
// rounded to 2 decimals: the estimate when ORS gives no road distance.
export function distanciaCircuitoKm(
  deposito: Coordenadas,
  paragens: Coordenadas[],
): number {
  let total = 0;
  let posicao = deposito;
  for (const ponto of paragens) {
    total += distanciaKm(posicao, ponto);
    posicao = ponto;
  }
  total += distanciaKm(posicao, deposito);
  return Math.round(total * 100) / 100;
}

const FORMATO_DATA_ACORES = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Atlantic/Azores',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// The route's day is the Azores calendar day, whatever the server's timezone.
export function dataAcores(agora: Date): string {
  return FORMATO_DATA_ACORES.format(agora);
}

// A real calendar day as AAAA-MM-DD: '2026-02-30' would otherwise roll over to March.
export function eDataValida(data: unknown): data is string {
  if (typeof data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data)) {
    return false;
  }
  const dia = diaUtc(data);
  return (
    !Number.isNaN(dia.getTime()) && dia.toISOString().slice(0, 10) === data
  );
}

// The route's day as the Date Prisma stores in a @db.Date column.
export function diaUtc(data: string): Date {
  return new Date(`${data}T00:00:00Z`);
}
