import type { Alerta } from './types/trashcanned';
import type { AlertaEvento } from './useEventosTempoReal';

// Thrown on a 401 so the caller can end the session.
export class SessaoExpirada extends Error {}

export function mapearAlertaEvento(a: AlertaEvento): Alerta {
  return {
    id: String(a.id),
    contentor_id: a.contentor_id ?? '',
    sensor_id: a.sensor_id ?? null,
    tipo: (a.tipo as Alerta['tipo']) ?? 'CONTENTOR_CHEIO',
    descricao: a.descricao,
    estado: a.estado,
    data: a.data,
  };
}

async function pedir<T>(url: string, token: string, method?: 'PATCH'): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...(method && { method }), headers: { Authorization: `Bearer ${token}` } });
  } catch {
    throw new Error('Sem ligação à API ao tratar os alertas.');
  }
  if (res.status === 401) throw new SessaoExpirada();
  if (!res.ok) {
    const corpo = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
    const msg = Array.isArray(corpo?.message) ? corpo.message.join(', ') : corpo?.message;
    throw new Error(msg || 'Erro ao tratar os alertas.');
  }
  return (await res.json()) as T;
}

// shortcut: only the first 100 open alerts, no paging; page if a deployment ever has more.
export async function listarAlertasAbertos(token: string): Promise<Alerta[]> {
  const pagina = await pedir<{ items: AlertaEvento[] }>(
    '/api/v1/exp/alertas?estado=ATIVO,RECONHECIDO&limit=100',
    token,
  );
  return pagina.items.map(mapearAlertaEvento);
}

export async function mudarEstadoAlerta(
  token: string,
  id: string,
  estado: 'RECONHECIDO' | 'RESOLVIDO',
): Promise<Alerta> {
  const accao = estado === 'RECONHECIDO' ? 'reconhecer' : 'resolver';
  return mapearAlertaEvento(await pedir<AlertaEvento>(`/api/v1/exp/alertas/${id}/${accao}`, token, 'PATCH'));
}
