import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import type { ParagemRota, PerfilUtilizador, Rota } from '../types/trashcanned';

interface Props {
  rotas: Rota[];
  perfil: PerfilUtilizador;
  onAprovarRota: (rotaId: string) => void;
  onAjustarParagens: (rotaId: string, novasParagens: ParagemRota[]) => void;
  onIniciarRota: (rotaId: string) => void;
  onRegistarRecolha: (rotaId: string, contentorId: string) => void;
}

export function VistaRotas({
  rotas,
  perfil,
  onAprovarRota,
  onAjustarParagens,
  onIniciarRota,
  onRegistarRecolha,
}: Props) {
  const rotasVisiveis =
    perfil === 'OPERADOR' ? rotas.filter((r) => r.estado !== 'GERADA') : rotas;

  const [selecionadaId, setSelecionadaId] = useState<string>(
    rotasVisiveis[0]?.id ?? ''
  );

  const rotaAtiva =
    rotasVisiveis.find((r) => r.id === selecionadaId) ?? rotasVisiveis[0] ?? null;

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  // Inicializa o mapa Leaflet uma vez
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current).setView([37.76, -25.63], 11);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Desenha a linha e marcadores sempre que a rota selecionada ou o estado mudar
  useEffect(() => {
    const group = layerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    if (!rotaAtiva) return;

    const pontos: L.LatLngExpression[] = [
      [rotaAtiva.deposito.latitude, rotaAtiva.deposito.longitude],
      ...rotaAtiva.paragens.map((p): L.LatLngExpression => [p.latitude, p.longitude]),
      [rotaAtiva.deposito.latitude, rotaAtiva.deposito.longitude],
    ];

    L.polyline(pontos, { color: '#2563eb', weight: 4 }).addTo(group);

    // Marcador do Depósito
    L.circleMarker([rotaAtiva.deposito.latitude, rotaAtiva.deposito.longitude], {
      radius: 8,
      fillColor: '#0f172a',
      color: '#ffffff',
      weight: 2,
      fillOpacity: 1,
    })
      .bindTooltip('Depósito Municipal (Início / Fim)')
      .addTo(group);

    // Marcadores das Paragens
    rotaAtiva.paragens.forEach((p) => {
      L.circleMarker([p.latitude, p.longitude], {
        radius: 10,
        fillColor: p.recolhido ? '#16a34a' : '#dc2626',
        color: '#ffffff',
        weight: 2,
        fillOpacity: 0.9,
      })
        .bindTooltip(`#${p.ordem} — ${p.contentor_id} (${p.recolhido ? 'Recolhido' : 'Pendente'})`)
        .addTo(group);
    });
  }, [rotaAtiva]);

  function moverParagem(index: number, direcao: -1 | 1) {
    if (!rotaAtiva) return;
    const copia = [...rotaAtiva.paragens];
    const alvo = index + direcao;
    if (alvo < 0 || alvo >= copia.length) return;
    [copia[index], copia[alvo]] = [copia[alvo], copia[index]];
    onAjustarParagens(
      rotaAtiva.id,
      copia.map((p, idx) => ({ ...p, ordem: idx + 1 }))
    );
  }

  function removerParagem(contentorId: string) {
    if (!rotaAtiva) return;
    const filtradas = rotaAtiva.paragens
      .filter((p) => p.contentor_id !== contentorId)
      .map((p, idx) => ({ ...p, ordem: idx + 1 }));
    onAjustarParagens(rotaAtiva.id, filtradas);
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '16px', height: '100%' }}>
      {/* Coluna Esquerda: Lista e Detalhe */}
      <div style={{ background: '#fff', padding: '16px', borderRadius: '8px', boxShadow: '0 1px 3px rgba(0,0,0,0.1)', overflowY: 'auto' }}>
        <h3 style={{ margin: '0 0 12px 0', fontSize: '16px' }}>Rotas de Recolha</h3>

        {rotasVisiveis.map((r) => (
          <div
            key={r.id}
            onClick={() => setSelecionadaId(r.id)}
            style={{
              padding: '10px',
              marginBottom: '8px',
              borderRadius: '6px',
              border: r.id === rotaAtiva?.id ? '2px solid #2563eb' : '1px solid #e2e8f0',
              background: r.id === rotaAtiva?.id ? '#eff6ff' : '#fff',
              cursor: 'pointer',
              fontSize: '13px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'bold' }}>
              <span>{r.id} ({r.data})</span>
              <span style={{ color: '#2563eb' }}>{r.estado}</span>
            </div>
            <div style={{ color: '#64748b', marginTop: '4px' }}>
              {r.distancia_estimada_km} km • {r.otimizada ? 'Otimizada (ORS)' : 'Fallback Distância'}
            </div>
            <div style={{ color: '#64748b' }}>Operador: {r.operador_nome}</div>
          </div>
        ))}

        {rotaAtiva && (
          <div style={{ marginTop: '16px', borderTop: '1px solid #e2e8f0', paddingTop: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <strong style={{ fontSize: '14px' }}>Paragens ({rotaAtiva.paragens.length})</strong>

              {perfil === 'SUPERVISOR' && rotaAtiva.estado === 'GERADA' && (
                <button
                  onClick={() => onAprovarRota(rotaAtiva.id)}
                  style={{ background: '#16a34a', color: '#fff', border: 'none', padding: '6px 10px', borderRadius: '4px', cursor: 'pointer', fontSize: '12px' }}
                >
                  Aprovar Rota
                </button>
              )}

              {perfil === 'OPERADOR' && rotaAtiva.estado === 'APROVADA' && (
                <button
                  onClick={() => onIniciarRota(rotaAtiva.id)}
                  style={{ background: '#2563eb', color: '#fff', border: 'none', padding: '6px 10px', borderRadius: '4px', cursor: 'pointer', fontSize: '12px' }}
                >
                  Iniciar Rota
                </button>
              )}
            </div>

            {rotaAtiva.paragens.map((p, idx) => (
              <div
                key={p.contentor_id}
                style={{
                  padding: '8px',
                  marginBottom: '8px',
                  border: '1px solid #e2e8f0',
                  borderRadius: '6px',
                  background: p.recolhido ? '#f0fdf4' : '#f8fafc',
                  fontSize: '13px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'bold' }}>
                  <span>{p.ordem}. {p.contentor_id}</span>
                  <span>{p.nivel_na_geracao.toFixed(0)}%</span>
                </div>
                <div style={{ color: '#475569', margin: '2px 0' }}>{p.zona}</div>

                {perfil === 'SUPERVISOR' && rotaAtiva.estado === 'GERADA' && (
                  <div style={{ display: 'flex', gap: '6px', marginTop: '6px' }}>
                    <button onClick={() => moverParagem(idx, -1)} disabled={idx === 0}>↑</button>
                    <button onClick={() => moverParagem(idx, 1)} disabled={idx === rotaAtiva.paragens.length - 1}>↓</button>
                    <button onClick={() => removerParagem(p.contentor_id)} style={{ color: '#dc2626', marginLeft: 'auto' }}>
                      Remover
                    </button>
                  </div>
                )}

                {perfil === 'OPERADOR' && rotaAtiva.estado === 'EM_CURSO' && (
                  <div style={{ marginTop: '6px' }}>
                    {p.recolhido ? (
                      <span style={{ color: '#16a34a', fontWeight: 'bold' }}>✓ Recolha registada</span>
                    ) : (
                      <button
                        onClick={() => onRegistarRecolha(rotaAtiva.id, p.contentor_id)}
                        style={{ background: '#0284c7', color: '#fff', border: 'none', padding: '4px 8px', borderRadius: '4px', cursor: 'pointer', fontSize: '12px' }}
                      >
                        Registar Recolha
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Coluna Direita: Mapa da Rota */}
      <div style={{ background: '#fff', padding: '12px', borderRadius: '8px', boxShadow: '0 1px 3px rgba(0,0,0,0.1)' }}>
        <div ref={mapContainerRef} style={{ width: '100%', height: '100%', minHeight: '400px', borderRadius: '6px' }} />
      </div>
    </div>
  );
}