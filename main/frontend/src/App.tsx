import { type FormEvent, useEffect, useState } from 'react';
import type { Alerta, Contentor, ParagemRota, PerfilUtilizador, Rota } from './types/trashcanned';
import { ALERTAS_MOCK, CONTENTORES_MOCK, ROTAS_MOCK } from './mocks/dadosMock';
import { MapaContentores } from './components/MapaContentores';
import { VistaRotas } from './components/VistaRotas';

const TOKEN_KEY = 'trashcanned_access_token';

interface Utilizador {
  id: number;
  nome: string;
  email: string;
  role: PerfilUtilizador;
  ativo: boolean;
  empresa: { id: number; nome: string } | null;
}

// Formato devolvido por GET /api/v1/exp/contentores (KAN-84)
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

// shortcut: volta a pedir a lista a cada 5 s; sai quando a KAN-46 enviar o nivel.atualizado por Socket.IO.
const INTERVALO_CONTENTORES_MS = 5000;

export function App() {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem(TOKEN_KEY),
  );
  const [email, setEmail] = useState('admin@trashcanned.pt');
  const [password, setPassword] = useState('trashcanned');
  const [erro, setErro] = useState<string | null>(null);
  const [aCarregar, setACarregar] = useState(false);

  const [utilizador, setUtilizador] = useState<Utilizador | null>(null);
  const [perfilSimulado, setPerfilSimulado] = useState<PerfilUtilizador>('SUPERVISOR');
  const [abaAtiva, setAbaAtiva] = useState<'MAPA' | 'ROTAS' | 'ADMIN' | 'TECNICO' | 'RELATORIOS'>('MAPA');

  const [contentores, setContentores] = useState<Contentor[]>(CONTENTORES_MOCK);
  const [selecionado, setSelecionado] = useState<Contentor | null>(CONTENTORES_MOCK[2] ?? null);
  const [alertas, setAlertas] = useState<Alerta[]>(ALERTAS_MOCK);
  const [rotas, setRotas] = useState<Rota[]>(ROTAS_MOCK);

  // Perfil efetivo: usa o do utilizador autenticado pela API, ou o simulado em modo offline
  const perfil: PerfilUtilizador = utilizador?.role ?? perfilSimulado;

  useEffect(() => {
    if (!token || token === 'modo-offline') {
      if (!token) {
        setUtilizador(null);
      }
      return;
    }

    const headers = { Authorization: `Bearer ${token}` };
    const sessaoExpirada = () => {
      localStorage.removeItem(TOKEN_KEY);
      setToken(null);
    };

    fetch('/api/v1/exp/me', { headers })
      .then(async (res) => {
        if (res.status === 401) return sessaoExpirada();
        if (res.ok) setUtilizador((await res.json()) as Utilizador);
      })
      .catch(() => setErro('Sem ligação à API (a mostrar dados mock).'));

    const carregarContentores = () =>
      fetch('/api/v1/exp/contentores?limit=100', { headers })
        .then(async (res) => {
          if (res.status === 401) return sessaoExpirada();
          if (!res.ok) return setErro('Erro ao carregar os contentores.');
          const pagina = (await res.json()) as { items: ContentorApi[] };

          // Adapta o formato da API (KAN-84) para o tipo Contentor usado no mapa
          const mapeados: Contentor[] = pagina.items.map((item, idx) => ({
            id: item.id,
            zona: item.zona,
            latitude: item.localizacao?.[0] ?? CONTENTORES_MOCK[idx % CONTENTORES_MOCK.length].latitude,
            longitude: item.localizacao?.[1] ?? CONTENTORES_MOCK[idx % CONTENTORES_MOCK.length].longitude,
            nivel_enchimento: item.nivel_atual ?? 0,
            limiar_aviso: item.limiar_aviso ?? 80,
            limiar_critico: item.limiar_critico ?? 95,
            estado: item.nivel_estado ?? 'NORMAL',
            sensor_id: item.sensor_id,
          }));

          if (mapeados.length > 0) {
            setContentores(mapeados);
          }
          setErro(null);
        })
        .catch(() => setErro('Sem ligação à API (a mostrar dados mock).'));

    void carregarContentores();
    const intervalo = setInterval(
      () => void carregarContentores(),
      INTERVALO_CONTENTORES_MS,
    );
    return () => clearInterval(intervalo);
  }, [token]);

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
        message?: string | string[];
      };

      if (!res.ok || !dados.access_token) {
        const msg = Array.isArray(dados.message)
          ? dados.message.join(', ')
          : dados.message;
        setErro(msg ?? 'Credenciais inválidas.');
        return;
      }

      localStorage.setItem(TOKEN_KEY, dados.access_token);
      setToken(dados.access_token);
    } catch {
      setErro('Não foi possível contactar o servidor. Podes entrar em Modo Offline para testar a UI.');
    } finally {
      setACarregar(false);
    }
  }

  function entrarModoOffline() {
    localStorage.setItem(TOKEN_KEY, 'modo-offline');
    setToken('modo-offline');
    setUtilizador(null);
    setContentores(CONTENTORES_MOCK);
    setErro(null);
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUtilizador(null);
    setErro(null);
  }

  function atualizarEstadoAlerta(id: string, novoEstado: 'RECONHECIDO' | 'RESOLVIDO') {
    setAlertas((prev) =>
      prev.map((a) => (a.id === id ? { ...a, estado: novoEstado } : a))
    );
  }
  function aprovarRota(rotaId: string) {
    setRotas((prev) =>
      prev.map((r) => (r.id === rotaId ? { ...r, estado: 'APROVADA' } : r))
    );
  }

  function ajustarParagensRota(rotaId: string, novasParagens: ParagemRota[]) {
    setRotas((prev) =>
      prev.map((r) => (r.id === rotaId ? { ...r, paragens: novasParagens } : r))
    );
  }

  function iniciarRota(rotaId: string) {
    setRotas((prev) =>
      prev.map((r) => (r.id === rotaId ? { ...r, estado: 'EM_CURSO' } : r))
    );
  }

  function registarRecolha(rotaId: string, contentorId: string) {
    setRotas((prev) =>
      prev.map((r) => {
        if (r.id !== rotaId) return r;
        const atualizadas = r.paragens.map((p) =>
          p.contentor_id === contentorId ? { ...p, recolhido: true } : p
        );
        const todasFeitas = atualizadas.every((p) => p.recolhido);
        return {
          ...r,
          paragens: atualizadas,
          estado: todasFeitas ? 'CONCLUIDA' : r.estado,
        };
      })
    );

    setContentores((prev) =>
      prev.map((c) =>
        c.id === contentorId
          ? { ...c, nivel_enchimento: 0, estado: 'NORMAL' }
          : c
      )
    );

    setAlertas((prev) =>
      prev.map((a) =>
        a.contentor_id === contentorId && a.estado !== 'RESOLVIDO'
          ? { ...a, estado: 'RESOLVIDO' }
          : a
      )
    );
  }

  if (!token) {
    return (
      <main style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem', maxWidth: '400px', margin: '4rem auto', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
        <h1 style={{ marginTop: 0 }}>TrashCanned — Entrar</h1>
        <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <label>
            E-mail
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              style={{ display: 'block', width: '100%', padding: '0.5rem', marginTop: '0.25rem', boxSizing: 'border-box' }}
            />
          </label>
          <label>
            Palavra-passe
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              style={{ display: 'block', width: '100%', padding: '0.5rem', marginTop: '0.25rem', boxSizing: 'border-box' }}
            />
          </label>
          {erro && <p style={{ color: 'crimson', margin: 0, fontSize: '14px' }}>{erro}</p>}
          <button type="submit" disabled={aCarregar} style={{ padding: '0.6rem', background: '#1e293b', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer' }}>
            {aCarregar ? 'A entrar...' : 'Entrar'}
          </button>
          <button type="button" onClick={entrarModoOffline} style={{ padding: '0.5rem', background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', borderRadius: '6px', cursor: 'pointer' }}>
            Entrar sem servidor (Dados Mock)
          </button>
        </form>
      </main>
    );
  }

  const alertasAbertos = alertas.filter((a) => a.estado !== 'RESOLVIDO');

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', display: 'flex', flexDirection: 'column', height: '100vh', margin: 0 }}>
      {/* Barra Superior */}
      <header style={{ background: '#1e293b', color: '#fff', padding: '12px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '24px' }}>
          <strong style={{ fontSize: '18px' }}>TrashCanned</strong>
          <nav style={{ display: 'flex', gap: '10px' }}>
            <button onClick={() => setAbaAtiva('MAPA')} style={estiloBotaoNav(abaAtiva === 'MAPA')}>Mapa & Alertas</button>
            {(perfil === 'SUPERVISOR' || perfil === 'OPERADOR') && (
              <button onClick={() => setAbaAtiva('ROTAS')} style={estiloBotaoNav(abaAtiva === 'ROTAS')}>Rotas</button>
            )}
            {perfil === 'TECNICO' && (
              <button onClick={() => setAbaAtiva('TECNICO')} style={estiloBotaoNav(abaAtiva === 'TECNICO')}>Dispositivos & Calibração</button>
            )}
            {perfil === 'ADMIN' && (
              <button onClick={() => setAbaAtiva('ADMIN')} style={estiloBotaoNav(abaAtiva === 'ADMIN')}>Administração</button>
            )}
            {(perfil === 'ADMIN' || perfil === 'SUPERVISOR') && (
              <button onClick={() => setAbaAtiva('RELATORIOS')} style={estiloBotaoNav(abaAtiva === 'RELATORIOS')}>Relatórios</button>
            )}
          </nav>
        </div>

        {/* Utilizador autenticado ou Seletor de Perfil em Modo Offline */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '13px' }}>
          {utilizador ? (
            <span>{utilizador.nome} (<strong>{utilizador.role}</strong>)</span>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span>Perfil (Mock):</span>
              <select
                value={perfilSimulado}
                onChange={(e) => {
                  setPerfilSimulado(e.target.value as PerfilUtilizador);
                  setAbaAtiva('MAPA');
                }}
                style={{ padding: '4px 8px', borderRadius: '4px' }}
              >
                <option value="SUPERVISOR">Supervisor</option>
                <option value="OPERADOR">Operador</option>
                <option value="TECNICO">Técnico</option>
                <option value="ADMIN">Administrador</option>
              </select>
            </div>
          )}
          <button type="button" onClick={handleLogout} style={{ padding: '4px 10px', borderRadius: '4px', border: '1px solid #64748b', background: 'transparent', color: '#fff', cursor: 'pointer' }}>
            Sair
          </button>
        </div>
      </header>

      {/* Conteúdo Principal */}
      <main style={{ flex: 1, padding: '16px', background: '#f1f5f9', overflow: 'auto' }}>
        {abaAtiva === 'MAPA' && (
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '16px', height: '100%' }}>
            {/* Coluna Esquerda: Mapa Leaflet */}
            <div style={{ background: '#fff', padding: '12px', borderRadius: '8px', boxShadow: '0 1px 3px rgba(0,0,0,0.1)', display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '13px' }}>
                <strong>Monitorização em Tempo Real (Açores)</strong>
                <span>🟢 &lt;80% | 🟡 80-94% | 🔴 &ge;95%</span>
              </div>
              <div style={{ flex: 1 }}>
                <MapaContentores
                  contentores={contentores}
                  selecionadoId={selecionado?.id ?? null}
                  onSelecionar={setSelecionado}
                />
              </div>
            </div>

            {/* Coluna Direita: Detalhe do Contentor + Painel de Alertas */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {/* Detalhe do Contentor (UC07) */}
              <section style={{ background: '#fff', padding: '16px', borderRadius: '8px', boxShadow: '0 1px 3px rgba(0,0,0,0.1)' }}>
                <h3 style={{ margin: '0 0 10px 0', fontSize: '16px' }}>Detalhe do Contentor</h3>
                {selecionado ? (
                  <div style={{ fontSize: '14px', lineHeight: '1.6' }}>
                    <div><strong>ID:</strong> {selecionado.id} ({selecionado.estado})</div>
                    <div><strong>Zona:</strong> {selecionado.zona}</div>
                    <div><strong>Enchimento:</strong> {selecionado.nivel_enchimento.toFixed(1)}% (Aviso: {selecionado.limiar_aviso}% | Crítico: {selecionado.limiar_critico}%)</div>
                    <div><strong>Sensor:</strong> {selecionado.sensor_id ?? 'Sem sensor'}</div>
                    <div><strong>Coordenadas:</strong> {selecionado.latitude}, {selecionado.longitude}</div>
                  </div>
                ) : (
                  <p style={{ color: '#64748b', fontSize: '14px' }}>Clica num marcador no mapa para ver detalhes.</p>
                )}
              </section>

              {/* Painel de Alertas (UC09) */}
              <section style={{ background: '#fff', padding: '16px', borderRadius: '8px', boxShadow: '0 1px 3px rgba(0,0,0,0.1)', flex: 1, overflow: 'auto' }}>
                <h3 style={{ margin: '0 0 10px 0', fontSize: '16px' }}>Alertas Ativos ({alertasAbertos.length})</h3>
                {alertasAbertos.length === 0 ? (
                  <p style={{ color: '#64748b', fontSize: '14px' }}>Sem alertas pendentes.</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {alertasAbertos.map((alerta) => (
                      <div key={alerta.id} style={{ border: '1px solid #e2e8f0', borderLeft: `4px solid ${alerta.tipo === 'CONTENTOR_CHEIO' ? '#dc2626' : '#f59e0b'}`, padding: '10px', borderRadius: '6px', fontSize: '13px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'bold' }}>
                          <span>{alerta.tipo}</span>
                          <span style={{ color: '#64748b' }}>{alerta.estado}</span>
                        </div>
                        <p style={{ margin: '6px 0' }}>{alerta.descricao}</p>
                        <div style={{ display: 'flex', gap: '8px' }}>
                          {alerta.estado === 'ATIVO' && (
                            <button onClick={() => atualizarEstadoAlerta(alerta.id, 'RECONHECIDO')} style={{ padding: '4px 8px', cursor: 'pointer' }}>
                              Reconhecer
                            </button>
                          )}
                          <button onClick={() => atualizarEstadoAlerta(alerta.id, 'RESOLVIDO')} style={{ padding: '4px 8px', cursor: 'pointer' }}>
                            Resolver
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        )}

        {abaAtiva === 'ROTAS' && (
          <VistaRotas
            rotas={rotas}
            perfil={perfil}
            onAprovarRota={aprovarRota}
            onAjustarParagens={ajustarParagensRota}
            onIniciarRota={iniciarRota}
            onRegistarRecolha={registarRecolha}
          />
        )}

        {abaAtiva !== 'MAPA' && abaAtiva !== 'ROTAS' && (
          <div style={{ background: '#fff', padding: '24px', borderRadius: '8px' }}>
            <h2>Secção: {abaAtiva}</h2>
            <p>Placeholder pronto para implementar o ecrã correspondente ao perfil <strong>{perfil}</strong>.</p>
          </div>
        )}  
      </main>
    </div>
  );
}

function estiloBotaoNav(ativo: boolean): React.CSSProperties {
  return {
    background: ativo ? '#3b82f6' : 'transparent',
    color: '#fff',
    border: '1px solid #475569',
    padding: '6px 12px',
    borderRadius: '6px',
    cursor: 'pointer',
  };
}

export default App;