import { type FormEvent, useCallback, useEffect, useState } from 'react';
import type { Alerta, Contentor, ParagemRota, PerfilUtilizador, Rota } from './types/trashcanned';
import { ALERTAS_MOCK, CONTENTORES_MOCK, ROTAS_MOCK } from './mocks/dadosMock';
import { corDoContentor, IconeContentorSvg, MapaContentores } from './components/MapaContentores';
import { VistaRotas } from './components/VistaRotas';
import {
  type AlertaEvento,
  type NivelAtualizadoEvento,
  useEventosTempoReal,
} from './useEventosTempoReal';

const TOKEN_KEY = 'trashcanned_access_token';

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
}

function comNivel(c: Contentor, e: NivelAtualizadoEvento): Contentor {
  return {
    ...c,
    nivel_enchimento: e.nivel_enchimento,
    ultima_comunicacao: new Date().toISOString(),
  };
}

function mapearAlertaEvento(a: AlertaEvento): Alerta {
  return {
    id: String(a.id),
    contentor_id: a.contentor_id ?? '',
    sensor_id: a.sensor_id ?? null,
    tipo: (a.tipo as Alerta['tipo']) ?? 'CONTENTOR_CHEIO',
    descricao: a.descricao,
    estado: a.estado,
    data: new Date().toISOString(),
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

  const [contentores, setContentores] = useState<Contentor[]>(CONTENTORES_MOCK);
  const [filtroZona, setFiltroZona] = useState<string>('TODOS');
  const [selecionado, setSelecionado] = useState<Contentor | null>(null);
  const [alertas, setAlertas] = useState<Alerta[]>(ALERTAS_MOCK);
  const [filtroTipoAlerta, setFiltroTipoAlerta] = useState<string>('TODOS');
  const [rotas, setRotas] = useState<Rota[]>(ROTAS_MOCK);

  const perfil: PerfilUtilizador = utilizador?.role ?? perfilSimulado;

  const sessaoExpirada = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
  }, []);

  const carregarContentores = useCallback(() => {
    if (!token || token === 'modo-offline') return;
    fetch('/api/v1/exp/contentores?limit=100', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        if (res.status === 401) return sessaoExpirada();
        if (!res.ok) return setErro('Erro ao carregar os contentores.');
        const pagina = (await res.json()) as { items: ContentorApi[] };

        const mapeados: Contentor[] = pagina.items.map((item, idx) => ({
          id: item.id,
          zona: item.zona,
          latitude: item.localizacao?.[0] ?? CONTENTORES_MOCK[idx % CONTENTORES_MOCK.length].latitude,
          longitude: item.localizacao?.[1] ?? CONTENTORES_MOCK[idx % CONTENTORES_MOCK.length].longitude,
          capacidade_litros: item.capacidade_l ?? 1000,
          nivel_enchimento: item.nivel_atual ?? 0,
          limiar_aviso: item.limiar_aviso ?? 80,
          limiar_critico: item.limiar_critico ?? 95,
          estado: 'ATIVO',
          sensor_id: item.sensor_id,
          ultima_comunicacao: new Date().toISOString(),
        }));

        if (mapeados.length > 0) setContentores(mapeados);
        setErro(null);
      })
      .catch(() => setErro('Sem ligação à API (a mostrar dados mock).'));
  }, [token, sessaoExpirada]);

  useEffect(() => {
    if (!token || token === 'modo-offline') {
      if (!token) setUtilizador(null);
      return;
    }

    fetch('/api/v1/exp/me', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        if (res.status === 401) return sessaoExpirada();
        if (res.ok) setUtilizador((await res.json()) as Utilizador);
      })
      .catch(() => setErro('Sem ligação à API (a mostrar dados mock).'));

    carregarContentores();
  }, [token, sessaoExpirada, carregarContentores]);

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
      const alertaId = String(a.id);
      setAlertas((atuais) => [
        mapearAlertaEvento(a),
        ...atuais.filter((x) => x.id !== alertaId),
      ]);
    },
    religado: carregarContentores,
    sessaoExpirada,
  });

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

      const dados = (await res.json()) as { access_token?: string; message?: string | string[] };

      if (!res.ok || !dados.access_token) {
        const msg = Array.isArray(dados.message) ? dados.message.join(', ') : dados.message;
        setErro(msg ?? 'Credenciais inválidas.');
        return;
      }

      localStorage.setItem(TOKEN_KEY, dados.access_token);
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
    setErro(null);
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUtilizador(null);
    setMenuAberto(false);
    setContentores(CONTENTORES_MOCK);
    setAlertas(ALERTAS_MOCK);
    setErro(null);
  }

  function atualizarEstadoAlerta(id: string, novoEstado: 'RECONHECIDO' | 'RESOLVIDO') {
    setAlertas((prev) => prev.map((a) => (a.id === id ? { ...a, estado: novoEstado } : a)));
  }

  function aprovarRota(rotaId: string) {
    setRotas((prev) => prev.map((r) => (r.id === rotaId ? { ...r, estado: 'APROVADA' } : r)));
  }

  function ajustarParagensRota(rotaId: string, novasParagens: ParagemRota[]) {
    setRotas((prev) => prev.map((r) => (r.id === rotaId ? { ...r, paragens: novasParagens } : r)));
  }

  function iniciarRota(rotaId: string) {
    setRotas((prev) => prev.map((r) => (r.id === rotaId ? { ...r, estado: 'EM_CURSO' } : r)));
  }

  function registarRecolha(rotaId: string, contentorId: string) {
    setRotas((prev) =>
      prev.map((r) => {
        if (r.id !== rotaId) return r;
        const atualizadas = r.paragens.map((p) =>
          p.contentor_id === contentorId ? { ...p, recolhido: true } : p
        );
        return {
          ...r,
          paragens: atualizadas,
          estado: atualizadas.every((p) => p.recolhido) ? 'CONCLUIDA' : r.estado,
        };
      })
    );

    setContentores((prev) =>
      prev.map((c) => (c.id === contentorId ? { ...c, nivel_enchimento: 0 } : c))
    );

    setAlertas((prev) =>
      prev.map((a) =>
        a.contentor_id === contentorId && a.estado !== 'RESOLVIDO' ? { ...a, estado: 'RESOLVIDO' } : a
      )
    );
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
        {!utilizador && (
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
              <div>Normal &lt;80% · Aviso &ge;80% · Crítico &ge;95%</div>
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
                {selecionado.nivel_enchimento >= selecionado.limiar_critico
                  ? 'Crítico'
                  : selecionado.nivel_enchimento >= selecionado.limiar_aviso
                  ? 'Aviso'
                  : 'Normal'}{' '}
                · {selecionado.nivel_enchimento.toFixed(1).replace('.', ',')}%
              </div>
              <div style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
                {Math.round((selecionado.nivel_enchimento / 100) * selecionado.capacidade_litros)} L / {selecionado.capacidade_litros} L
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
                <option value="AVISO_ENCHIMENTO" style={{ background: 'var(--bg-dark)' }}>Tipo: AVISO_ENCHIMENTO ▾</option>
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
            onAprovarRota={aprovarRota}
            onAjustarParagens={ajustarParagensRota}
            onIniciarRota={iniciarRota}
            onRegistarRecolha={registarRecolha}
          />
        )}

        {/* PLACEHOLDERS PARA SPRINT 3 (KAN-59, KAN-60, KAN-61) */}
        {(secao === 'ADMIN' || secao === 'TECNICO' || secao === 'RELATORIOS') && (
          <div className="tc-card">
            <h2 style={{ marginTop: 0 }}>Secção: {secao}</h2>
            <p style={{ color: 'var(--text-secondary)', marginBottom: 0 }}>
              Ecrã reservado para a próxima fase (Sprint 3) do perfil <strong>{perfil}</strong>.
            </p>
          </div>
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