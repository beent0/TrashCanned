// Rejects when the promise has not settled in time; the timer is always cleared, so no handle is left open.
export async function comTimeout<T>(
  promessa: Promise<T>,
  ms: number,
): Promise<T> {
  let temporizador: NodeJS.Timeout | undefined;
  const expirado = new Promise<never>((_, rejeitar) => {
    temporizador = setTimeout(
      () => rejeitar(new Error(`Sem resposta em ${ms} ms`)),
      ms,
    );
  });
  try {
    return await Promise.race([promessa, expirado]);
  } finally {
    clearTimeout(temporizador);
  }
}
