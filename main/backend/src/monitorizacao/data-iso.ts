const ISO_DATA_HORA =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::([0-5]\d)(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

// Strict ISO 8601 date-time with time zone; impossible dates (02-31, T24:00) are rejected by a round trip.
export function lerDataIso(valor: string): Date | null {
  const m = ISO_DATA_HORA.exec(valor);
  if (!m) return null;
  const [ano, mes, dia, hora, min] = m.slice(1, 6).map(Number);
  const local = new Date(Date.UTC(ano, mes - 1, dia, hora, min));
  if (
    local.getUTCFullYear() !== ano ||
    local.getUTCMonth() !== mes - 1 ||
    local.getUTCDate() !== dia ||
    local.getUTCHours() !== hora ||
    local.getUTCMinutes() !== min
  ) {
    return null;
  }
  const data = new Date(valor);
  return Number.isNaN(data.getTime()) ? null : data;
}
