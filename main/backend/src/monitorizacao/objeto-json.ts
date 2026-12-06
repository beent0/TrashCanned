// Parses an MQTT payload that must be a JSON object; the reason is reported as-is when it is not.
export function lerObjetoJson(
  texto: string,
): { motivo: string } | { corpo: Record<string, unknown> } {
  let corpo: unknown;
  try {
    corpo = JSON.parse(texto);
  } catch {
    return { motivo: 'Payload não é JSON válido' };
  }
  if (typeof corpo !== 'object' || corpo === null || Array.isArray(corpo)) {
    return { motivo: 'Payload não é um objeto JSON' };
  }
  return { corpo: corpo as Record<string, unknown> };
}
