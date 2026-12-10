import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Alerta, Contentor, EstadoRota, ParagemRota, PerfilUtilizador, Rota } from './types/trashcanned';
import { ALERTAS_MOCK, CONTENTORES_MOCK, ROTAS_MOCK } from './mocks/dadosMock';
import { corDoContentor, IconeContentorSvg, MapaContentores } from './components/MapaContentores';
import { type OperadorRota, VistaRotas } from './components/VistaRotas';
import { VistaTecnico } from './components/VistaTecnico';
import { VistaAdmin } from './components/VistaAdmin';
import { listarAlertasAbertos, mapearAlertaEvento, mudarEstadoAlerta, SessaoExpirada } from './alertasApi';
import { VistaRelatorios } from './components/VistaRelatorios';
import {
  type NivelAtualizadoEvento,
  useEventosTempoReal,
} from './useEventosTempoReal';

const TOKEN_KEY = 'trashcanned_access_token';
const DEPOSITO_PADRAO = { latitude: 37.7445, longitude: -25.652 };
const OPERADORES_MOCK: OperadorRota[] = [{ id: 3, nome: 'Carlos Silva' }];

interface Utilizador {
  id: number;
  nome: string;
  email: string;
  role: PerfilUtilizador;
  ativo: boolean;
  empresa: { id: number; nome: string } | null;
}

interface ContentorApi {
  id: string;
  zona: string;
  localizacao?: [number, number];
  capacidade_l: number;
  nivel_atual: number | null;
  nivel_estado: 'NORMAL' | 'AVISO' | 'CRITICO' | null;
  limiar_aviso?: number;
  limiar_critico?: number;
  sensor_id: string | null;
  ultima_comunicacao?: string | null;
}

interface ParagemRotaApi {
  id: number;
  ordem: number;
  contentor_id: string;
  recolhida: boolean;
}

interface RotaApi {
  id: number;
  data: string;
  estado: EstadoRota;
  deposito_id: number;
  supervisor_id: number | null;
  operador_id: number | null;
  otimizada: boolean;
  distancia_estimada_km: number;
  duracao_estimada_min: number | null;
  hora_inicio: string | null;
  hora_fim: string | null;
  paragens: ParagemRotaApi[];
}

function mapearRotaApi(
  r: RotaApi,
  contentores: Contentor[],
  operadores: OperadorRota[],
): Rota {
  const porId = new Map(contentores.map((c) => [c.id, c]));
  const operador =
    r.operador_id !== null
      ? operadores.find((op) => op.id === r.operador_id)
      : undefined;

  const paragens = [...r.paragens]
    .sort((a, b) => a.ordem - b.ordem)
    .map((p) => {
      const c = porId.get(p.contentor_id);
      return {
        id: p.id,
        ordem: p.ordem,
        contentor_id: p.contentor_id,
        zona: c?.zona ?? 'Zona indisponível',
        latitude: c?.latitude ?? DEPOSITO_PADRAO.latitude,
        longitude: c?.longitude ?? DEPOSITO_PADRAO.longitude,
        nivel_na_geracao: c ? c.nivel_enchimento : null,
        recolhido: p.recolhida,
      };
    });

  return {
    id: String(r.id),
    data: r.data,
    estado: r.estado,
    otimizada: r.otimizada,
    distancia_estimada_km: r.distancia_estimada_km,
    duracao_estimada_min: r.duracao_estimada_min,
    operador_id: r.operador_id !== null ? String(r.operador_id) : '',
    operador_nome:
      operador?.nome ??
      (r.operador_id !== null ? `Operador #${r.operador_id}` : 'Por atribuir'),
    deposito: DEPOSITO_PADRAO,
    paragens,
  };
}

async function lerMensagemErro(res: Response, fallback: string): Promise<string> {
  try {
    const dados = (await res.json()) as { message?: string | string[] };
    if (Array.isArray(dados.message) && dados.message.length > 0) {
      return dados.message.join(', ');
    }
    if (typeof dados.message === 'string' && dados.message.trim().length > 0) {
      return dados.message;
    }
  } catch {
    // Corpo não-JSON: usa a mensagem por omissão.
  }
  return fallback;
}

function comNivel(c: Contentor, e: NivelAtualizadoEvento): Contentor {
  return {
    ...c,
    nivel_enchimento: e.nivel_enchimento,
    ultima_comunicacao: new Date().toISOString(),
  };
}

type SecaoAtiva = 'MAPA' | 'DETALHE_CONTENTOR' | 'ALERTAS' | 'ROTAS' | 'ADMIN' | 'TECNICO' | 'RELATORIOS';

function LogoFolha({ tamanho = 32 }: { tamanho?: number }) {
  return (
    <svg width={tamanho} height={tamanho * 1.15} viewBox="0 0 40 46" fill="none">
      {/* Pino gota verde fiel ao Figma */}
      <path
        d="M20 2C10.059 2 2 10.059 2 20c0 12.2 18 24 18 24s18-11.8 18-24c0-9.941-8.059-18-18-18z"
        fill="#3e7c24"
      />
      {/* Folha branca inclinada no interior */}
      <path
        d="M23.5 11.5C16.2 12.2 12.5 17.8 13.8 25.5c5.8.8 11.4-2.8 12.2-10.2.2-1.6-.6-3.1-2.5-3.8z"
        fill="#ffffff"
      />
      {/* Nervura central da folha */}
      <path
        d="M14.2 25.2C16.8 21.2 19.6 18.2 22.8 15.2"
        stroke="#3e7c24"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconeHamburger() {
  return (
    <svg width="34" height="30" viewBox="0 0 34 30" fill="none">
      <rect x="1" y="1" width="32" height="6.5" rx="3.25" fill="#3e7c24" />
      <rect x="1" y="11.75" width="32" height="6.5" rx="3.25" fill="#3e7c24" />
      <rect x="1" y="22.5" width="32" height="6.5" rx="3.25" fill="#3e7c24" />
    </svg>
  );
}

function IconeSetaVoltar() {
  return (
    <svg width="34" height="30" viewBox="0 0 34 30" fill="none">
      <path
        d="M14 4L3 15L14 26M3 15H31"
        stroke="#3e7c24"
        strokeWidth="4.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [email, setEmail] = useState('admin@trashcanned.pt');
  const [password, setPassword] = useState('trashcanned');
  const [erro, setErro] = useState<string | null>(null);
  const [aCarregar, setACarregar] = useState(false);

  const [utilizador, setUtilizador] = useState<Utilizador | null>(null);
  const [perfilSimulado, setPerfilSimulado] = useState<PerfilUtilizador>('SUPERVISOR');
  const [secao, setSecao] = useState<SecaoAtiva>('MAPA');
  const [menuAberto, setMenuAberto] = useState(false);

  const [contentores, setContentores] = useState<Contentor[]>(() =>
    localStorage.getItem(TOKEN_KEY) === 'modo-offline' ? CONTENTORES_MOCK : [],
  );
  const [filtroZona, setFiltroZona] = useState<string>('TODOS');
  const [selecionado, setSelecionado] = useState<Contentor | null>(null);
  const [alertas, setAlertas] = useState<Alerta[]>(() =>
    localStorage.getItem(TOKEN_KEY) === 'modo-offline' ? ALERTAS_MOCK : [],
  );
  const [filtroTipoAlerta, setFiltroTipoAlerta] = useState<string>('TODOS');
  const [rotasMock, setRotasMock] = useState<Rota[]>(ROTAS_MOCK);
  const [rotasApi, setRotasApi] = useState<RotaApi[]>([]);
  const [operadoresApi, setOperadoresApi] = useState<OperadorRota[]>([]);
  const [aCarregarRotas, setACarregarRotas] = useState(false);
  const [aGerarRota, setAGerarRota] = useState(false);
  const [aSubmeterRota, setASubmeterRota] = useState(false);
  const [erroRotas, setErroRotas] = useState<string | null>(null);
  const [sucessoRotas, setSucessoRotas] = useState<string | null>(null);
  const [rotaSelecionadaId, setRotaSelecionadaId] = useState<string>('');
  const [simuladorOperador, setSimuladorOperador] = useState(false);
  const [sensorParaCalibrar, setSensorParaCalibrar] = useState<string | null>(null);

  const perfil: PerfilUtilizador = utilizador?.role ?? perfilSimulado;
  const podeVerRotas =
    utilizador?.role === 'SUPERVISOR' || utilizador?.role === 'OPERADOR';
  const tokenAtualRef = useRef<string | null>(token);

  tokenAtualRef.current = token;
  const ultimoAlertaSocketMsRef = useRef<number>(0);

  const tokenAtualRef = useRef<string | null>(token);
  tokenAtualRef.current = token;
  const ultimoAlertaSocketMsRef = useRef<number>(0);

  const operadoresDisponiveis = useMemo(
    () => (token === 'modo-offline' ? OPERADORES_MOCK : operadoresApi),
    [token, operadoresApi],
  );

  const rotas = useMemo(
    () =>
      token === 'modo-offline'
        ? rotasMock
        : rotasApi.map((r) => mapearRotaApi(r, contentores, operadoresApi)),
    [token, rotasMock, rotasApi, contentores, operadoresApi],
  );

  const sessaoExpirada = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUtilizador(null);
    setAlertas([]);
    setRotasApi([]);
    setOperadoresApi([]);
    setErroRotas(null);
    setSucessoRotas(null);
    setRotaSelecionadaId('');
    setSecao('MAPA');
  }, []);

  // KAN-110: street path for the route map; null makes the map draw straight lines.
  const obterTrajeto = useCallback(
    async (rotaId: string): Promise<[number, number][] | null> => {
      const res = await fetch(`/api/v1/exp/rotas/${rotaId}/trajeto`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        sessaoExpirada();
        return null;
      }
      if (!res.ok) return null;
      const dados = (await res.json()) as { coordenadas?: [number, number][] };
      return dados.coordenadas ?? null;
    },
    [token, sessaoExpirada],
  );

  const carregarContentores = useCallback(
    (signal?: AbortSignal) => {
      const tokenPedido = token;
      if (!tokenPedido || tokenPedido === 'modo-offline') return;
      fetch('/api/v1/exp/contentores?limit=100', {
        headers: { Authorization: `Bearer ${tokenPedido}` },
        signal,
      })
        .then(async (res) => {
          if (signal?.aborted || tokenAtualRef.current !== tokenPedido) return;
          if (res.status === 401) return sessaoExpirada();
          if (!res.ok) return setErro('Erro ao carregar os contentores.');
          const pagina = (await res.json()) as { items: ContentorApi[] };
          if (signal?.aborted || tokenAtualRef.current !== tokenPedido) return;

          const mapeados: Contentor[] = pagina.items.map((item, idx) => ({
            id: item.id,
            zona: item.zona,
            latitude: item.localizacao?.[0] ?? CONTENTORES_MOCK[idx % CONTENTORES_MOCK.length].latitude,
            longitude: item.localizacao?.[1] ?? CONTENTORES_MOCK[idx % CONTENTORES_MOCK.length].longitude,
            capacidade_litros: item.capacidade_l ?? 1000,
            nivel_enchimento: item.nivel_atual ?? null,
            limiar_aviso: item.limiar_aviso ?? 80,
            limiar_critico: item.limiar_critico ?? 95,
            estado: 'ATIVO',
            sensor_id: item.sensor_id,
            ultima_comunicacao: item.ultima_comunicacao ?? null,
          }));

          setContentores(mapeados);
          setErro(null);
        })
        .catch((err: unknown) => {
          if ((err as { name?: string })?.name === 'AbortError') return;
          if (tokenAtualRef.current !== tokenPedido) return;
          setErro('Sem ligação à API (a mostrar dados mock).');
        });
    },
    [token, sessaoExpirada],
  );

  const carregarAlertas = useCallback(
    (signal?: AbortSignal) => {
      const tokenPedido = token;
      if (!tokenPedido || tokenPedido === 'modo-offline') return;
      const inicioPedidoMs = Date.now();
      listarAlertasAbertos(tokenPedido)
        .then((listaApi) => {
          if (signal?.aborted || tokenAtualRef.current !== tokenPedido) return;
          setAlertas((atuais) => {
            if (ultimoAlertaSocketMsRef.current < inicioPedidoMs) {
              return listaApi;
            }
            const idsApi = new Set(listaApi.map((a) => a.id));
            const recentesSocket = atuais.filter((a) => !idsApi.has(a.id));
            return [...recentesSocket, ...listaApi];
          });
        })
        .catch((e: Error) => {
          if (signal?.aborted || tokenAtualRef.current !== tokenPedido) return;
          if (e instanceof SessaoExpirada) {
            sessaoExpirada();
          } else {
            setErro(e.message);
          }
        });
    },
    [token, sessaoExpirada],
  );

  const carregarRotas = useCallback(
    async (signal?: AbortSignal) => {
      const tokenPedido = token;
      if (!tokenPedido || tokenPedido === 'modo-offline') return;
      setACarregarRotas(true);
      try {
        const res = await fetch('/api/v1/exp/rotas?limit=100', {
          headers: { Authorization: `Bearer ${tokenPedido}` },
          signal,
        });
        if (signal?.aborted || tokenAtualRef.current !== tokenPedido) return;
        if (res.status === 401) {
          sessaoExpirada();
          return;
        }
        if (res.status === 403) {
          setRotasApi([]);
          setErroRotas(null);
          return;
        }
        if (!res.ok) {
          const msg = await lerMensagemErro(res, 'Erro ao carregar as rotas.');
          if (tokenAtualRef.current === tokenPedido) setErroRotas(msg);
          return;
        }
        const pagina = (await res.json()) as { items: RotaApi[] };
        if (signal?.aborted || tokenAtualRef.current !== tokenPedido) return;
        setRotasApi(pagina.items);
        setErroRotas(null);
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (tokenAtualRef.current === tokenPedido) {
          setErroRotas('Sem ligação à API ao carregar as rotas.');
        }
      } finally {
        if (tokenAtualRef.current === tokenPedido) {
          setACarregarRotas(false);
        }
      }
    },
    [token, sessaoExpirada],
  );

  const carregarOperadores = useCallback(
    async (signal?: AbortSignal) => {
      const tokenPedido = token;
      if (!tokenPedido || tokenPedido === 'modo-offline' || utilizador?.role !== 'SUPERVISOR') {
        return;
      }
      try {
        const res = await fetch('/api/v1/exp/utilizadores?role=OPERADOR&ativo=true&limit=100', {
          headers: { Authorization: `Bearer ${tokenPedido}` },
          signal,
        });
        if (signal?.aborted || tokenAtualRef.current !== tokenPedido) return;
        if (res.status === 401) {
          sessaoExpirada();
          return;
        }
        if (!res.ok) return;
        const pagina = (await res.json()) as { items: OperadorRota[] };
        if (signal?.aborted || tokenAtualRef.current !== tokenPedido) return;
        setOperadoresApi(pagina.items.map((op) => ({ id: op.id, nome: op.nome })));
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    },
    [token, utilizador?.role, sessaoExpirada],
  );

  // Demo truck switch (KAN-72): off unless the API says otherwise.
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/v1/exp/config', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((cfg) => {
        if (!controller.signal.aborted) {
          setSimuladorOperador(cfg?.simulador_operador === true);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!token || token === 'modo-offline') {
      if (!token) setUtilizador(null);
      return;
    }

    const controller = new AbortController();
    const tokenPedido = token;

    fetch('/api/v1/exp/me', {
      headers: { Authorization: `Bearer ${tokenPedido}` },
      signal: controller.signal,
    })
      .then(async (res) => {
        if (controller.signal.aborted || tokenAtualRef.current !== tokenPedido) return;
        if (res.status === 401) return sessaoExpirada();
        if (res.ok) setUtilizador((await res.json()) as Utilizador);
      })
      .catch((err: unknown) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (tokenAtualRef.current === tokenPedido) {
          setErro('Sem ligação à API (a mostrar dados mock).');
        }
      });

    carregarContentores(controller.signal);
    carregarAlertas(controller.signal);

    return () => controller.abort();
  }, [token, sessaoExpirada, carregarContentores, carregarAlertas]);

  useEffect(() => {
    if (!token || token === 'modo-offline' || !podeVerRotas) return;
    const controller = new AbortController();
    void carregarRotas(controller.signal);
    void carregarOperadores(controller.signal);
    return () => controller.abort();
  }, [token, podeVerRotas, carregarRotas, carregarOperadores]);

  // Subscrição em tempo real via Socket.IO (KAN-46) quando autenticado com servidor
  const tokenSocket = token && token !== 'modo-offline' ? token : null;
  useEventosTempoReal(tokenSocket, {
    nivelAtualizado: (e) => {
      setContentores((atuais) =>
        atuais.map((c) => (c.id === e.contentor_id ? comNivel(c, e) : c)),
      );
      setSelecionado((atual) =>
        atual && atual.id === e.contentor_id ? comNivel(atual, e) : atual,
      );
    },
    alerta: (a) => {
      ultimoAlertaSocketMsRef.current = Date.now();
      const alertaId = String(a.id);
      setAlertas((atuais) => [
        mapearAlertaEvento(a),
        ...atuais.filter((x) => x.id !== alertaId),
      ]);
    },
    rota: () => {
      if (podeVerRotas) void carregarRotas();
    },
    religado: () => {
      carregarContentores();
      carregarAlertas();
      if (podeVerRotas) void carregarRotas();
    },
    sessaoExpirada,
  });

  async function gerarRota() {
    if (!token || token === 'modo-offline') return;
    setAGerarRota(true);
    setErroRotas(null);
    setSucessoRotas(null);
    try {
      const res = await fetch('/api/v1/exp/rotas/gerar', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      });
      if (res.status === 401) {
        sessaoExpirada();
        return;
      }
      if (!res.ok) {
        const padrao =
          res.status === 409
            ? 'Já existe uma rota aprovada ou em curso para hoje.'
            : res.status === 422
            ? 'Nenhum contentor elegível (>= 80%) para gerar rota.'
            : 'Erro ao gerar rota.';
        setErroRotas(await lerMensagemErro(res, padrao));
        return;
      }
      const novaRota = (await res.json()) as RotaApi;
      setRotasApi((atuais) => [
        novaRota,
        ...atuais.filter((r) => r.id !== novaRota.id),
      ]);
      setRotaSelecionadaId(String(novaRota.id));
      setSucessoRotas('Rota gerada com sucesso.');
      void carregarRotas();
    } catch {
      setErroRotas('Sem ligação à API ao tentar gerar a rota.');
    } finally {
      setAGerarRota(false);
    }
  }

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setACarregar(true);

    try {
      const res = await fetch('/api/v1/exp/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });

      const dados = (await res.json()) as {
        access_token?: string;
        utilizador?: Utilizador;
        message?: string | string[];
      };

      if (!res.ok || !dados.access_token) {
        const msg = Array.isArray(dados.message) ? dados.message.join(', ') : dados.message;
        setErro(msg ?? 'Credenciais inválidas.');
        return;
      }

      localStorage.setItem(TOKEN_KEY, dados.access_token);
      if (dados.utilizador) {
        setUtilizador(dados.utilizador);
      }
      setToken(dados.access_token);
    } catch {
      setErro('Servidor indisponível. Podes entrar em modo de simulação abaixo.');
    } finally {
      setACarregar(false);
    }
  }

  function entrarModoOffline() {
    localStorage.setItem(TOKEN_KEY, 'modo-offline');
    setToken('modo-offline');
    setUtilizador(null);
    setContentores(CONTENTORES_MOCK);
    setAlertas(ALERTAS_MOCK);
    setRotasMock(ROTAS_MOCK);
    setRotasApi([]);
    setOperadoresApi([]);
    setErroRotas(null);
    setSucessoRotas(null);
    setRotaSelecionadaId('');
    setErro(null);
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUtilizador(null);
    setMenuAberto(false);
    setSecao('MAPA');
    setContentores([]);
    // Mock alerts only through offline mode, so the next login never shows them.
    setAlertas([]);
    setRotasMock(ROTAS_MOCK);
    setRotasApi([]);
    setOperadoresApi([]);
    setErroRotas(null);
    setSucessoRotas(null);
    setRotaSelecionadaId('');
    setErro(null);
  }

  function atualizarEstadoAlerta(id: string, novoEstado: 'RECONHECIDO' | 'RESOLVIDO') {
    if (token === 'modo-offline') {
      setAlertas((prev) => prev.map((a) => (a.id === id ? { ...a, estado: novoEstado } : a)));
      return;
    }
    const tokenPedido = token;
    if (!tokenPedido) return;
    mudarEstadoAlerta(tokenPedido, id, novoEstado)
      .then((novo) => {
        if (tokenAtualRef.current !== tokenPedido) return;
        setAlertas((prev) => prev.map((a) => (a.id === id ? novo : a)));
      })
      .catch((e: Error) => {
        if (tokenAtualRef.current !== tokenPedido) return;
        if (e instanceof SessaoExpirada) {
          sessaoExpirada();
        } else {
          setErro(e.message);
        }
      });
  }

  async function aprovarRota(rotaId: string, operadorId: number) {
    if (token === 'modo-offline') {
      const op = OPERADORES_MOCK.find((o) => o.id === operadorId);
      setRotasMock((prev) =>
        prev.map((r) =>
          r.id === rotaId
            ? {
                ...r,
                estado: 'APROVADA',
                operador_id: String(operadorId),
                operador_nome: op?.nome ?? r.operador_nome,
              }
            : r,
        ),
      );
      setSucessoRotas('Rota aprovada e atribuída ao operador.');
      return;
    }

    if (!token) return;
    setASubmeterRota(true);
    setErroRotas(null);
    setSucessoRotas(null);
    try {
      const res = await fetch(`/api/v1/exp/rotas/${rotaId}/aprovar`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ operador_id: operadorId }),
      });
      if (res.status === 401) {
        sessaoExpirada();
        return;
      }
      if (!res.ok) {
        setErroRotas(await lerMensagemErro(res, 'Erro ao aprovar a rota.'));
        return;
      }
      const atualizada = (await res.json()) as RotaApi;
      setRotasApi((atuais) =>
        atuais.map((r) => (r.id === atualizada.id ? atualizada : r)),
      );
      setSucessoRotas('Rota aprovada e atribuída ao operador.');
      void carregarRotas();
    } catch {
      setErroRotas('Sem ligação à API ao aprovar a rota.');
    } finally {
      setASubmeterRota(false);
    }
  }

  async function ajustarParagensRota(rotaId: string, novasParagens: ParagemRota[]) {
    if (token === 'modo-offline') {
      setRotasMock((prev) =>
        prev.map((r) => (r.id === rotaId ? { ...r, paragens: novasParagens } : r)),
      );
      return;
    }

    if (!token) return;
    setASubmeterRota(true);
    setErroRotas(null);
    setSucessoRotas(null);
    try {
      const res = await fetch(`/api/v1/exp/rotas/${rotaId}/ajustar`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          paragens: novasParagens.map((p, idx) => ({
            contentor_id: p.contentor_id,
            ordem: idx + 1,
          })),
        }),
      });
      if (res.status === 401) {
        sessaoExpirada();
        return;
      }
      if (!res.ok) {
        setErroRotas(await lerMensagemErro(res, 'Erro ao ajustar as paragens da rota.'));
        return;
      }
      const atualizada = (await res.json()) as RotaApi;
      setRotasApi((atuais) =>
        atuais.map((r) => (r.id === atualizada.id ? atualizada : r)),
      );
      setSucessoRotas('Ordem das paragens atualizada.');
    } catch {
      setErroRotas('Sem ligação à API ao ajustar as paragens.');
    } finally {
      setASubmeterRota(false);
    }
  }

  async function iniciarRota(rotaId: string) {
    if (token === 'modo-offline') {
      setRotasMock((prev) =>
        prev.map((r) => (r.id === rotaId ? { ...r, estado: 'EM_CURSO' } : r)),
      );
      setSucessoRotas('Rota iniciada.');
      return;
    }

    if (!token) return;
    setASubmeterRota(true);
    setErroRotas(null);
    setSucessoRotas(null);
    try {
      const res = await fetch(`/api/v1/exp/rotas/${rotaId}/iniciar`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });
      if (res.status === 401) {
        sessaoExpirada();
        return;
      }
      if (!res.ok) {
        setErroRotas(await lerMensagemErro(res, 'Erro ao iniciar a rota.'));
        return;
      }
      const atualizada = (await res.json()) as RotaApi;
      setRotasApi((atuais) =>
        atuais.map((r) => (r.id === atualizada.id ? atualizada : r)),
      );
      setSucessoRotas('Rota iniciada.');
      void carregarRotas();
    } catch {
      setErroRotas('Sem ligação à API ao iniciar a rota.');
    } finally {
      setASubmeterRota(false);
    }
  }

  async function registarRecolha(
    rotaId: string,
    contentorId: string,
    paragemId?: number,
  ) {
    if (token === 'modo-offline') {
      setRotasMock((prev) =>
        prev.map((r) => {
          if (r.id !== rotaId) return r;
          const atualizadas = r.paragens.map((p) =>
            p.contentor_id === contentorId ? { ...p, recolhido: true } : p,
          );
          return {
            ...r,
            paragens: atualizadas,
            estado: atualizadas.every((p) => p.recolhido) ? 'CONCLUIDA' : r.estado,
          };
        }),
      );

      setContentores((prev) =>
        prev.map((c) => (c.id === contentorId ? { ...c, nivel_enchimento: 0 } : c)),
      );

      setAlertas((prev) =>
        prev.map((a) =>
          a.contentor_id === contentorId && a.estado !== 'RESOLVIDO'
            ? { ...a, estado: 'RESOLVIDO' }
            : a,
        ),
      );
      setSucessoRotas('Recolha registada.');
      return;
    }

    if (!token) return;
    const rotaAtual = rotasApi.find((r) => String(r.id) === rotaId);
    const idParagem =
      paragemId ??
      rotaAtual?.paragens.find((p) => p.contentor_id === contentorId)?.id;

    if (!idParagem) {
      setErroRotas('Não foi possível identificar a paragem selecionada.');
      return;
    }

    setASubmeterRota(true);
    setErroRotas(null);
    setSucessoRotas(null);
    try {
      const agoraMs = Date.now();
      const inicioMs = rotaAtual?.hora_inicio
        ? new Date(rotaAtual.hora_inicio).getTime()
        : 0;
      const dataHora = new Date(Math.max(agoraMs - 500, inicioMs)).toISOString();

      const res = await fetch(
        `/api/v1/exp/rotas/${rotaId}/paragens/${idParagem}/recolhas`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ data_hora: dataHora }),
        },
      );
      if (res.status === 401) {
        sessaoExpirada();
        return;
      }
      if (!res.ok) {
        setErroRotas(await lerMensagemErro(res, 'Erro ao registar a recolha.'));
        return;
      }
      const recolha = (await res.json()) as { rota_concluida?: boolean };
      setSucessoRotas(
        recolha.rota_concluida
          ? 'Última recolha registada. Rota concluída!'
          : 'Recolha registada com sucesso.',
      );
      void carregarRotas();
      carregarContentores();
    } catch {
      setErroRotas('Sem ligação à API ao registar a recolha.');
    } finally {
      setASubmeterRota(false);
    }
  }

  // --- ECRÃ 01: ENTRAR (Portátil · 01 · Entrar.png) ---
  if (!token) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--bg-main)' }}>
        <header style={{ background: 'var(--bg-dark)', padding: '24px 64px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <LogoFolha tamanho={32} />
            <strong style={{ fontSize: '24px' }}>TrashCanned</strong>
          </div>
          <div className="tc-subtitle-caps" style={{ marginTop: '10px', marginLeft: '44px' }}>
            ACESSO SEGURO
          </div>
        </header>

        <main style={{ flex: 1, padding: '40px 64px', maxWidth: '1280px', width: '100%' }}>
          <h1 style={{ fontSize: '28px', margin: '0 0 8px 0' }}>Monitorização urbana</h1>
          <p style={{ color: 'var(--text-secondary)', margin: '0 0 28px 0', fontSize: '15px' }}>
            Aceda à sua área de trabalho com a conta atribuída pelo administrador.
          </p>

          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '18px', maxWidth: '1120px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '8px' }}>
                Email profissional
              </label>
              <input
                className="tc-input"
                type="email"
                placeholder="nome@municipio.pt"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '8px' }}>
                Palavra-passe
              </label>
              <input
                className="tc-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            {erro && <p style={{ color: '#fca5a5', margin: 0, fontSize: '14px' }}>{erro}</p>}

            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', marginTop: '4px' }}>
              <button type="submit" disabled={aCarregar} className="tc-btn-primary" style={{ minWidth: '280px' }}>
                {aCarregar ? 'A entrar...' : 'Entrar'}
              </button>
              <button type="button" onClick={entrarModoOffline} className="tc-btn-secondary">
                Entrar com Dados Simulados
              </button>
            </div>

            <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
              O seu perfil e as permissões são definidos pela entidade. Não é permitido o registo público.
            </p>
          </form>
        </main>

        <footer style={{ background: 'var(--bg-dark)', padding: '20px 64px', fontSize: '12px', color: 'var(--text-muted)' }}>
          Plataforma de gestão de resíduos · ES
        </footer>
      </div>
    );
  }

  // Títulos dinâmicos iguais aos mockups do Figma
  const tituloCabecalho =
    secao === 'DETALHE_CONTENTOR' && selecionado
      ? selecionado.id
      : secao === 'ALERTAS'
      ? 'Alertas'
      : secao === 'ROTAS'
      ? perfil === 'OPERADOR'
        ? 'A minha rota'
        : 'Rever rota'
      : secao === 'RELATORIOS'
      ? 'Relatórios'
      : secao === 'TECNICO'
      ? 'Manutenção'
      : secao === 'ADMIN'
      ? 'Administração'
      : 'Mapa em tempo real';

  const subtituloCabecalho =
    secao === 'DETALHE_CONTENTOR'
      ? `${perfil} · CONTENTOR`
      : `${perfil} · ${utilizador ? utilizador.nome.toUpperCase() : 'DADOS SIMULADOS'}`;

  const alertasAbertos = alertas.filter((a) => a.estado !== 'RESOLVIDO');
  const alertasFiltrados =
    filtroTipoAlerta === 'TODOS'
      ? alertasAbertos
      : alertasAbertos.filter((a) => a.tipo === filtroTipoAlerta);

  const zonasDisponiveis = Array.from(new Set(contentores.map((c) => c.zona)));
  const contentoresFiltrados =
    filtroZona === 'TODOS' ? contentores : contentores.filter((c) => c.zona === filtroZona);

  // Itens do SideMenu por perfil (SideMenu - Operador / Supervisor / Tecnico / Admin)
  const itensMenu: { label: string; destino: SecaoAtiva }[] =
    perfil === 'OPERADOR'
      ? [
          { label: 'Mapa', destino: 'MAPA' },
          { label: 'A minha rota', destino: 'ROTAS' },
          { label: `Alertas (${alertasAbertos.length})`, destino: 'ALERTAS' },
        ]
      : perfil === 'SUPERVISOR'
      ? [
          { label: 'Mapa em tempo real', destino: 'MAPA' },
          { label: 'Rotas', destino: 'ROTAS' },
          { label: `Alertas (${alertasAbertos.length})`, destino: 'ALERTAS' },
          { label: 'Relatórios', destino: 'RELATORIOS' },
        ]
      : perfil === 'TECNICO'
      ? [
          { label: 'Mapa em tempo real', destino: 'MAPA' },
          { label: 'Dispositivos', destino: 'TECNICO' },
          { label: `Alertas (${alertasAbertos.length})`, destino: 'ALERTAS' },
        ]
      : [
          { label: 'Visão Geral (Mapa)', destino: 'MAPA' },
          { label: 'Administração', destino: 'ADMIN' },
          { label: `Alertas (${alertasAbertos.length})`, destino: 'ALERTAS' },
          { label: 'Relatórios', destino: 'RELATORIOS' },
        ];

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--bg-main)' }}>
      {/* Gaveta Lateral (SideMenu do Figma) */}
      {menuAberto && (
        <div
          onClick={() => setMenuAberto(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 2000 }}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '290px',
              height: '100%',
              background: 'var(--bg-main)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              boxShadow: '4px 0 24px rgba(0,0,0,0.45)',
            }}
          >
            <div>
              <div style={{ background: 'var(--bg-dark)', padding: '28px 24px', display: 'flex', alignItems: 'center', gap: '12px' }}>
                <LogoFolha tamanho={30} />
                <strong style={{ fontSize: '22px' }}>TrashCanned</strong>
              </div>

              <nav style={{ padding: '20px 14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {itensMenu.map((item) => (
                  <button
                    key={item.destino}
                    onClick={() => {
                      setSecao(item.destino);
                      setMenuAberto(false);
                      setErroRotas(null);
                      setSucessoRotas(null);
                    }}
                    style={{
                      textAlign: 'left',
                      padding: '12px 16px',
                      borderRadius: '8px',
                      border: 'none',
                      background: secao === item.destino ? 'var(--accent-lime)' : 'var(--bg-card)',
                      color: secao === item.destino ? 'var(--accent-lime-text)' : '#fff',
                      fontWeight: 600,
                      fontSize: '14px',
                      cursor: 'pointer',
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </nav>
            </div>

            <div style={{ background: 'var(--bg-dark)', padding: '18px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 600, fontSize: '14px' }}>
                {utilizador?.nome ?? perfil}
              </span>
              <button
                onClick={handleLogout}
                style={{ background: 'transparent', border: 'none', color: '#fff', fontWeight: 600, cursor: 'pointer', fontSize: '13px' }}
              >
                Sair
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Barra Superior (Portátil) */}
      <header style={{ background: 'var(--bg-dark)', padding: '22px 48px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '22px' }}>
          {secao === 'DETALHE_CONTENTOR' ? (
            <button
              onClick={() => setSecao('MAPA')}
              title="Voltar ao mapa"
              style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '8px 0 0 0', display: 'flex', alignItems: 'center' }}
            >
              <IconeSetaVoltar />
            </button>
          ) : (
            <button
              onClick={() => setMenuAberto(true)}
              title="Abrir menu"
              style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '8px 0 0 0', display: 'flex', alignItems: 'center' }}
            >
              <IconeHamburger />
            </button>
          )}

          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <LogoFolha tamanho={30} />
              <h1 style={{ margin: 0, fontSize: '23px', fontWeight: 700 }}>{tituloCabecalho}</h1>
            </div>
            <div className="tc-subtitle-caps" style={{ marginTop: '8px', marginLeft: '2px' }}>
              {subtituloCabecalho}
            </div>
          </div>
        </div>

        {/* Seletor rápido de perfil quando em modo de simulação */}
        {token === 'modo-offline' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: 'var(--text-secondary)' }}>
            <span>Simular perfil:</span>
            <select
              value={perfilSimulado}
              onChange={(e) => {
                setPerfilSimulado(e.target.value as PerfilUtilizador);
                setSecao('MAPA');
              }}
              style={{ background: 'var(--bg-card)', color: '#fff', border: '1px solid var(--border-subtle)', padding: '6px 10px', borderRadius: '8px' }}
            >
              <option value="SUPERVISOR">Supervisor</option>
              <option value="OPERADOR">Operador</option>
              <option value="TECNICO">Técnico</option>
              <option value="ADMIN">Administrador</option>
            </select>
          </div>
        )}
      </header>

      {/* Conteúdo Principal */}
      <main style={{ flex: 1, padding: '24px 48px', maxWidth: '1400px', width: '100%', margin: '0 auto' }}>
        {/* ECRÃ 09: MAPA EM TEMPO REAL */}
        {secao === 'MAPA' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Barra de filtro de zona (igual ao mockup 09) */}
            <div className="tc-card" style={{ padding: '12px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <select
                value={filtroZona}
                onChange={(e) => setFiltroZona(e.target.value)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#fff',
                  fontSize: '14px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  outline: 'none',
                  appearance: 'none',
                  WebkitAppearance: 'none',
                  paddingRight: '12px',
                }}
              >
                <option value="TODOS" style={{ background: 'var(--bg-dark)' }}>Todos · Zona ▾</option>
                {zonasDisponiveis.map((z) => (
                  <option key={z} value={z} style={{ background: 'var(--bg-dark)' }}>{z} ▾</option>
                ))}
              </select>

              <button
                onClick={() => setSecao('ALERTAS')}
                className="tc-btn-dark"
              >
                Alertas ativos ({alertasAbertos.length})
              </button>
            </div>

            <div style={{ height: '540px' }}>
              <MapaContentores
                contentores={contentoresFiltrados}
                selecionadoId={selecionado?.id ?? null}
                onSelecionar={(c) => {
                  setSelecionado(c);
                  setSecao('DETALHE_CONTENTOR');
                }}
              />
            </div>

            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              <div>Atualizado agora · {utilizador ? 'tempo real (Socket.IO)' : 'simulação'}</div>
              <div>Normal &lt;80% · Aviso &ge;80% · Crítico &ge;95% · Sem leituras (cinzento)</div>
            </div>
          </div>
        )}

        {/* ECRÃS 10, 11 e 12: DETALHE DO CONTENTOR (UC07) */}
        {secao === 'DETALHE_CONTENTOR' && selecionado && (
          <div style={{ maxWidth: '1100px', margin: '0 auto', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '18px' }}>
            <IconeContentorSvg cor={corDoContentor(selecionado)} tamanho={130} />

            {/* Cartão central de estado */}
            <div className="tc-card" style={{ textAlign: 'center', minWidth: '240px', padding: '18px 28px' }}>
              <div
                style={{
                  fontSize: '20px',
                  fontWeight: 700,
                  color: corDoContentor(selecionado),
                  marginBottom: '6px',
                }}
              >
                {selecionado.nivel_enchimento === null
                  ? 'Sem leituras'
                  : `${
                      selecionado.nivel_enchimento >= selecionado.limiar_critico
                        ? 'Crítico'
                        : selecionado.nivel_enchimento >= selecionado.limiar_aviso
                        ? 'Aviso'
                        : 'Normal'
                    } · ${selecionado.nivel_enchimento.toFixed(1).replace('.', ',')}%`}
              </div>
              <div style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
                {selecionado.nivel_enchimento === null
                  ? `Capacidade ${selecionado.capacidade_litros} L`
                  : `${Math.round((selecionado.nivel_enchimento / 100) * selecionado.capacidade_litros)} L / ${selecionado.capacidade_litros} L`}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px' }}>
                Última comunicação:{' '}
                {selecionado.ultima_comunicacao
                  ? new Date(selecionado.ultima_comunicacao).toLocaleString('pt-PT')
                  : 'sem leituras'}
              </div>
            </div>

            {/* Cartão Capacidade & Sensor */}
            <div className="tc-card" style={{ width: '100%', textAlign: 'center' }}>
              <strong style={{ display: 'block', marginBottom: '6px' }}>Capacidade total · {selecionado.capacidade_litros} L</strong>
              <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                Limiares · Aviso {selecionado.limiar_aviso}% / Crítico {selecionado.limiar_critico}%
              </div>
              <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                Sensor associado · {selecionado.sensor_id ?? 'Sem sensor'}
              </div>
              {selecionado.sensor_id && (perfil === 'TECNICO' || perfil === 'ADMIN') && (
                <div style={{ marginTop: '12px' }}>
                  <button
                    type="button"
                    className="tc-btn-primary"
                    onClick={() => {
                      setSensorParaCalibrar(selecionado.sensor_id);
                      setSecao('TECNICO');
                    }}
                  >
                    Dispositivos e calibração
                  </button>
                </div>
              )}
            </div>

            {/* Cartão Localização e Zona */}
            <div className="tc-card" style={{ width: '100%', display: 'flex', justifyContent: 'space-around', textAlign: 'center' }}>
              <div>
                <strong style={{ display: 'block', marginBottom: '4px' }}>Localização no mapa</strong>
                <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                  {selecionado.latitude.toFixed(4)}; {selecionado.longitude.toFixed(4)}
                </span>
              </div>
              <div>
                <strong style={{ display: 'block', marginBottom: '4px' }}>Zona</strong>
                <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>{selecionado.zona}</span>
              </div>
            </div>
          </div>
        )}

        {/* ECRÃ 13: ALERTAS (UC09) */}
        {secao === 'ALERTAS' && (
          <div style={{ maxWidth: '1100px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div className="tc-card" style={{ padding: '12px 16px' }}>
              <select
                value={filtroTipoAlerta}
                onChange={(e) => setFiltroTipoAlerta(e.target.value)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--accent-lime)',
                  fontSize: '14px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  outline: 'none',
                  appearance: 'none',
                  WebkitAppearance: 'none',
                  paddingRight: '12px',
                }}
              >
                <option value="TODOS" style={{ background: 'var(--bg-dark)' }}>Tipo: todos ▾</option>
                <option value="CONTENTOR_CHEIO" style={{ background: 'var(--bg-dark)' }}>Tipo: CONTENTOR_CHEIO ▾</option>
                <option value="CONTENTOR_QUASE_CHEIO" style={{ background: 'var(--bg-dark)' }}>Tipo: CONTENTOR_QUASE_CHEIO ▾</option>
              </select>
            </div>

            <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
              {alertasFiltrados.length} alerta(s) ativo(s) · prioridade e data
            </div>

            {alertasFiltrados.length === 0 ? (
              <div className="tc-card">
                <p style={{ margin: 0, color: 'var(--text-secondary)' }}>Sem alertas pendentes.</p>
              </div>
            ) : (
              alertasFiltrados.map((alerta) => (
                <div key={alerta.id} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div className="tc-card" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <strong style={{ fontSize: '15px' }}>
                      {alerta.tipo === 'CONTENTOR_CHEIO' ? 'CRÍTICO' : 'AVISO'} · {alerta.tipo}
                    </strong>
                    <div style={{ fontSize: '14px' }}>{alerta.descricao}</div>
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                      Estado: {alerta.estado} · reconhecer ou resolver ao registar recolha
                    </div>
                    <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
                      <button
                        className="tc-btn-dark"
                        onClick={() => {
                          const c = contentores.find((item) => item.id === alerta.contentor_id);
                          if (c) {
                            setSelecionado(c);
                            setSecao('DETALHE_CONTENTOR');
                          }
                        }}
                      >
                        Ver contentor
                      </button>
                      <button
                        className="tc-btn-dark"
                        onClick={() => atualizarEstadoAlerta(alerta.id, 'RESOLVIDO')}
                      >
                        Resolver
                      </button>
                    </div>
                  </div>

                  {alerta.estado === 'ATIVO' && (
                    <div>
                      <button
                        className="tc-btn-primary"
                        onClick={() => atualizarEstadoAlerta(alerta.id, 'RECONHECIDO')}
                      >
                        Reconhecer alerta
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* ECRÃS 14, 15, 17 e 18: ROTAS */}
        {secao === 'ROTAS' && (
          <VistaRotas
            rotas={rotas}
            perfil={perfil}
            operadores={operadoresDisponiveis}
            aCarregar={token !== 'modo-offline' && aCarregarRotas}
            aGerar={aGerarRota}
            aSubmeter={aSubmeterRota}
            erro={erroRotas}
            sucesso={sucessoRotas}
            selecionadaId={rotaSelecionadaId || undefined}
            onSelecionarRota={setRotaSelecionadaId}
            onGerarRota={token && token !== 'modo-offline' ? gerarRota : undefined}
            onAprovarRota={aprovarRota}
            onAjustarParagens={ajustarParagensRota}
            onIniciarRota={iniciarRota}
            onRegistarRecolha={registarRecolha}
            simuladorOperador={simuladorOperador}
            obterTrajeto={token && token !== 'modo-offline' ? obterTrajeto : undefined}
          />
        )}

        {/* ECRÃS 21 e 22: TÉCNICO — DISPOSITIVOS E CALIBRAÇÃO (KAN-60) */}
        {secao === 'TECNICO' && (
          <VistaTecnico
            token={token}
            contentores={contentores}
            sensorInicialId={sensorParaCalibrar}
            onLimparSensorInicial={() => setSensorParaCalibrar(null)}
            onSessaoExpirada={sessaoExpirada}
          />
        )}

        {/* ECRÃ 20: ADMINISTRAÇÃO (KAN-59) */}
        {secao === 'ADMIN' && (
          <VistaAdmin
            token={token}
            utilizadorAtualId={utilizador?.id ?? null}
            contentoresFallback={contentores}
            onSessaoExpirada={sessaoExpirada}
            onContentoresAlterados={carregarContentores}
          />
        )}

        {/* ECRÃ 19: RELATÓRIOS (KAN-61) */}
        {secao === 'RELATORIOS' && (
          <VistaRelatorios
            token={token}
            contentores={contentores}
            alertas={alertas}
            rotas={rotas}
            onSessaoExpirada={sessaoExpirada}
          />
        )}
      </main>

      {/* Rodapé escuro fiel ao mockup */}
      <footer style={{ background: 'var(--bg-dark)', padding: '18px 48px', fontSize: '12px', color: 'var(--text-muted)' }}>
        Plataforma de gestão de resíduos · ES
      </footer>
    </div>
  );
}

export default App;