import { useState } from 'react';
import type { Alerta, Contentor, PerfilUtilizador } from './types/trashcanned';
import { ALERTAS_MOCK, CONTENTORES_MOCK } from './mocks/dadosMock';
import { MapaContentores } from './components/MapaContentores';

export function App() {
  const [perfil, setPerfil] = useState<PerfilUtilizador>('SUPERVISOR');
  const [abaAtiva, setAbaAtiva] = useState<'MAPA' | 'ROTAS' | 'ADMIN' | 'TECNICO' | 'RELATORIOS'>('MAPA');
  const [contentores] = useState<Contentor[]>(CONTENTORES_MOCK);
  const [selecionado, setSelecionado] = useState<Contentor | null>(CONTENTORES_MOCK[2]);
  const [alertas, setAlertas] = useState<Alerta[]>(ALERTAS_MOCK);

  function atualizarEstadoAlerta(id: string, novoEstado: 'RECONHECIDO' | 'RESOLVIDO') {
    setAlertas((prev) =>
      prev.map((a) => (a.id === id ? { ...a, estado: novoEstado } : a))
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

        {/* Seletor temporário de Perfil (até KAN-26 estar pronto) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
          <span>Simular Perfil:</span>
          <select
            value={perfil}
            onChange={(e) => {
              setPerfil(e.target.value as PerfilUtilizador);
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

        {abaAtiva !== 'MAPA' && (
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