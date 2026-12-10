export interface RespostaPaginada<T> {
  items: T[];
  total?: number;
  limit?: number;
  offset?: number;
}

export class PaginacaoNaoAutorizada extends Error {}

export async function listarTodasPaginas<T>(
  baseUrl: string,
  token: string,
  options?: {
    signal?: AbortSignal;
    pageSize?: number;
    onHttpError?: (res: Response) => Promise<never> | never;
  },
): Promise<T[]> {
  const pageSize = options?.pageSize ?? 100;
  const todos: T[] = [];
  let offset = 0;

  while (true) {
    const separador = baseUrl.includes('?') ? '&' : '?';
    const url = `${baseUrl}${separador}limit=${pageSize}&offset=${offset}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: options?.signal,
    });

    if (res.status === 401) {
      throw new PaginacaoNaoAutorizada();
    }
    if (!res.ok) {
      if (options?.onHttpError) {
        await options.onHttpError(res);
      }
      throw new Error(`Erro HTTP ${res.status}`);
    }

    const dados = (await res.json()) as RespostaPaginada<T> | T[];
    if (Array.isArray(dados)) {
      return dados;
    }

    const items = dados.items ?? [];
    todos.push(...items);

    if (typeof dados.total === 'number') {
      if (todos.length >= dados.total || items.length === 0) break;
    } else if (items.length < pageSize) {
      break;
    }

    offset += items.length;
  }

  return todos;
}