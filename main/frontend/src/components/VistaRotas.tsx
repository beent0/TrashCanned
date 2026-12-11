import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import type { ParagemRota, PerfilUtilizador, Rota } from '../types/trashcanned';
import { type Ponto, posicaoNoTrajeto } from '../simulador/posicaoNoTrajeto';
import { dividirEmTrocos } from '../trocosRota';

// Demo truck (KAN-72): each leg takes the same time, whatever its length.
const DURACAO_TRECHO_MS = 3000;

export interface OperadorRota {
  id: number;
  nome: string;
}

interface Props {
  rotas: Rota[];
  perfil: PerfilUtilizador;
  operadores?: OperadorRota[];
  aCarregar?: boolean;
  aGerar?: boolean;
  aSubmeter?: boolean;
  erro?: string | null;
  sucesso?: string | null;
  selecionadaId?: string;
  onSelecionarRota?: (rotaId: string) => void;
  onGerarRota?: () => void;
  onAprovarRota: (rotaId: string, operadorId: number) => void;
  onAjustarParagens: (rotaId: string, novasParagens: ParagemRota[]) => void;
  onIniciarRota: (rotaId: string) => void;
  onRegistarRecolha: (rotaId: string, contentorId: string, paragemId?: number) => void;
  simuladorOperador?: boolean;
  // KAN-110: street path [lat, lng][] for a route; null when ORS cannot draw it.
  obterTrajeto?: (rotaId: string) => Promise<Ponto[] | null>;
}

// Numbered round marker (KAN-110): stops show their ordem, the depot an S.
function marcadorNumerado(texto: string, fundo: string, borda: string): L.DivIcon {
  return L.divIcon({
    className: '',
    html: `<div style="width:22px;height:22px;border-radius:50%;background:${fundo};border:2px solid ${borda};color:#fff;font:700 11px/18px system-ui,sans-serif;text-align:center;box-sizing:border-box;box-shadow:0 1px 3px rgba(0,0,0,.4)">${texto}</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

function tituloRota(id: string): string {
  return /^Rota/i.test(id) ? id : `Rota #${id}`;
}

function textoEstadoNivel(nivel: number | null): string {
  if (nivel === null) return 'Pendente';
  if (nivel >= 95) return 'Crítico';
  if (nivel >= 80) return 'Aviso';
  return 'Normal';
}

export function VistaRotas({
  rotas,
  perfil,
  operadores = [],
  aCarregar = false,
  aGerar = false,
  aSubmeter = false,
  erro = null,
  sucesso = null,
  selecionadaId: selecionadaProp,
  onSelecionarRota,
  onGerarRota,
  onAprovarRota,
  onAjustarParagens,
  onIniciarRota,
  onRegistarRecolha,
  simuladorOperador = false,
  obterTrajeto,
}: Props) {
  const rotasVisiveis =
    perfil === 'OPERADOR' ? rotas.filter((r) => r.estado !== 'GERADA') : rotas;

  const [selecionadaLocal, setSelecionadaLocal] = useState<string>(
    rotasVisiveis[0]?.id ?? '',
  );
  const selecionadaId = selecionadaProp ?? selecionadaLocal;
  const selecionar = (id: string) => {
    setSelecionadaLocal(id);
    onSelecionarRota?.(id);
  };

  const [modoAjustar, setModoAjustar] = useState(false);
  const [operadorSelecionadoId, setOperadorSelecionadoId] = useState<string>('');

  const operadorIdEfetivo =
    operadorSelecionadoId && operadores.some((op) => String(op.id) === operadorSelecionadoId)
      ? operadorSelecionadoId
      : operadores[0]
      ? String(operadores[0].id)
      : '';

  const rotaAtiva =
    rotasVisiveis.find((r) => r.id === selecionadaId) ?? rotasVisiveis[0] ?? null;

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  // The route key the map was last fitted to: live sensor events must not reset the user's zoom (KAN-114).
  const enquadradaRef = useRef<string | null>(null);
  const temRota = rotaAtiva !== null;

  useEffect(() => {
    if (modoAjustar || !temRota) {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      return;
    }

    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current).setView([37.743, -25.672], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    enquadradaRef.current = null;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [modoAjustar, temRota]);

  // Fetch the street path only when the route or its stop order changes: live
  // sensor events rebuild rotaAtiva often and must not spend the ORS quota.
  const chaveTrajeto = rotaAtiva
    ? `${rotaAtiva.id}:${rotaAtiva.paragens.map((p) => p.contentor_id).join(',')}`
    : '';
  const [trajeto, setTrajeto] = useState<{ chave: string; pontos: Ponto[] | null } | null>(
    null,
  );
  const rotaIdTrajeto = rotaAtiva?.id;
  useEffect(() => {
    if (!obterTrajeto || !rotaIdTrajeto) return;
    let cancelado = false;
    obterTrajeto(rotaIdTrajeto)
      .catch(() => null)
      .then((pontos) => {
        if (!cancelado) setTrajeto({ chave: chaveTrajeto, pontos });
      });
    return () => {
      cancelado = true;
    };
  }, [obterTrajeto, rotaIdTrajeto, chaveTrajeto]);
  const trajetoAtual = trajeto?.chave === chaveTrajeto ? trajeto : null;
  // No fetcher (offline demo) or ORS failed: straight lines between the stops.
  const usarLinhasRetas = !obterTrajeto || (trajetoAtual !== null && trajetoAtual.pontos === null);

  useEffect(() => {
    const group = layerGroupRef.current;
    const map = mapRef.current;
    if (!group || !map || !rotaAtiva || modoAjustar) return;
    group.clearLayers();

    const paragens = rotaAtiva.paragens.map((p): Ponto => [p.latitude, p.longitude]);
    const pontos: Ponto[] = [
      [rotaAtiva.deposito.latitude, rotaAtiva.deposito.longitude],
      ...paragens,
      [rotaAtiva.deposito.latitude, rotaAtiva.deposito.longitude],
    ];

    // Orange line as in the Figma mockup: along the streets when ORS draws it (KAN-110).
    // While the street path loads, no line, so it does not jump from straight to streets.
    // Each leg turns green once the stop it ends at is collected; the way back, once all are (KAN-116).
    const linha = trajetoAtual?.pontos ?? (usarLinhasRetas ? pontos : null);
    if (linha) {
      const feitas = rotaAtiva.paragens.map((p) => p.recolhido);
      dividirEmTrocos(linha, paragens).forEach((troco, i) => {
        const feito = i < feitas.length ? feitas[i] : feitas.every(Boolean);
        L.polyline(troco, { color: feito ? '#9cd35e' : '#f97316', weight: 4 }).addTo(group);
      });
    }

    L.marker([rotaAtiva.deposito.latitude, rotaAtiva.deposito.longitude], {
      icon: marcadorNumerado('S', '#1f2937', '#f97316'),
    })
      .bindTooltip('Depósito (Início / Fim)')
      .addTo(group);

    rotaAtiva.paragens.forEach((p) => {
      const cor = p.recolhido ? '#9cd35e' : '#f97316';
      L.marker([p.latitude, p.longitude], { icon: marcadorNumerado(String(p.ordem), cor, cor) })
        .bindTooltip(
          `#${p.ordem} · ${p.contentor_id} (${p.recolhido ? 'Recolhido' : 'Pendente'})`,
        )
        .addTo(group);
    });

    if (pontos.length > 1 && enquadradaRef.current !== chaveTrajeto) {
      map.fitBounds(L.latLngBounds(pontos), { padding: [24, 24], maxZoom: 14 });
      enquadradaRef.current = chaveTrajeto;
    }
  }, [rotaAtiva, modoAjustar, trajetoAtual, usarLinhasRetas, chaveTrajeto]);

  // Where the demo truck is now, per route; never sent to the backend.
  // The leg lives here too: live sensor events rebuild rotaAtiva and re-run the effect, which must not restart it.
  const camiaoRef = useRef<{
    rotaId: string;
    ponto: Ponto;
    trecho?: { alvo: string; de: Ponto; inicio: number };
  } | null>(null);
  const comCamiao =
    simuladorOperador && perfil === 'OPERADOR' && rotaAtiva?.estado === 'EM_CURSO' && !modoAjustar;

  useEffect(() => {
    const map = mapRef.current;
    if (!comCamiao || !map || !rotaAtiva) return;

    const deposito: Ponto = [rotaAtiva.deposito.latitude, rotaAtiva.deposito.longitude];
    const recolhidas = rotaAtiva.paragens.filter((p) => p.recolhido);
    const ultima = recolhidas[recolhidas.length - 1];
    const proxima = rotaAtiva.paragens.find((p) => !p.recolhido);

    // After a reload, resume from the last stop picked up (or the depot).
    if (camiaoRef.current?.rotaId !== rotaAtiva.id) {
      camiaoRef.current = {
        rotaId: rotaAtiva.id,
        ponto: ultima ? [ultima.latitude, ultima.longitude] : deposito,
      };
    }
    const camiao = camiaoRef.current;
    const marcador = L.marker(camiao.ponto, {
      icon: L.divIcon({ html: '🚛', className: '', iconSize: [28, 28], iconAnchor: [14, 14] }),
      zIndexOffset: 1000,
    })
      .bindTooltip('Camião (simulado)')
      .addTo(map);

    // No next stop: the truck stays at the last one.
    if (!proxima) return () => void marcador.remove();

    if (camiao.trecho?.alvo !== proxima.contentor_id) {
      camiao.trecho = { alvo: proxima.contentor_id, de: camiao.ponto, inicio: performance.now() };
    }
    const { de, inicio } = camiao.trecho;
    const trecho: Ponto[] = [de, [proxima.latitude, proxima.longitude]];
    let frame = 0;
    const avancar = (agora: number) => {
      const fracao = Math.min(1, (agora - inicio) / DURACAO_TRECHO_MS);
      camiao.ponto = posicaoNoTrajeto(trecho, fracao);
      marcador.setLatLng(camiao.ponto);
      if (fracao < 1) frame = requestAnimationFrame(avancar);
    };
    frame = requestAnimationFrame(avancar);

    return () => {
      cancelAnimationFrame(frame);
      marcador.remove();
    };
  }, [comCamiao, rotaAtiva]);

  function moverParagem(index: number, direcao: -1 | 1) {
    if (!rotaAtiva) return;
    const copia = [...rotaAtiva.paragens];
    const alvo = index + direcao;
    if (alvo < 0 || alvo >= copia.length) return;
    [copia[index], copia[alvo]] = [copia[alvo], copia[index]];
    onAjustarParagens(
      rotaAtiva.id,
      copia.map((p, idx) => ({ ...p, ordem: idx + 1 })),
    );
  }

  function removerParagem(contentorId: string) {
    if (!rotaAtiva || rotaAtiva.paragens.length <= 1) return;
    const filtradas = rotaAtiva.paragens
      .filter((p) => p.contentor_id !== contentorId)
      .map((p, idx) => ({ ...p, ordem: idx + 1 }));
    onAjustarParagens(rotaAtiva.id, filtradas);
  }

  const bannerErro = erro ? (
    <div
      role="alert"
      className="tc-card"
      style={{
        borderColor: 'rgba(248, 113, 113, 0.45)',
        backgroundColor: 'rgba(127, 29, 29, 0.45)',
        color: '#fecaca',
        fontSize: '14px',
      }}
    >
      <strong>Aviso:</strong> {erro}
    </div>
  ) : null;

  const bannerSucesso = sucesso ? (
    <div
      role="status"
      className="tc-card"
      style={{
        borderColor: 'rgba(184, 225, 122, 0.45)',
        backgroundColor: 'rgba(62, 124, 36, 0.35)',
        color: 'var(--accent-lime)',
        fontSize: '14px',
      }}
    >
      {sucesso}
    </div>
  ) : null;

  if (aCarregar && !rotaAtiva) {
    return (
      <div style={{ maxWidth: '1100px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {bannerErro}
        {bannerSucesso}
        <div className="tc-card">
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>A carregar rotas...</p>
        </div>
      </div>
    );
  }

  if (!rotaAtiva) {
    return (
      <div style={{ maxWidth: '1100px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {bannerErro}
        {bannerSucesso}
        <div
          className="tc-card"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '16px',
          }}
        >
          <div>
            <strong style={{ display: 'block', marginBottom: '4px', fontSize: '15px' }}>
              {perfil === 'OPERADOR'
                ? 'Sem rotas atribuídas neste momento.'
                : 'Sem rotas geradas neste momento.'}
            </strong>
            <span style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>
              {perfil === 'SUPERVISOR'
                ? 'Pode gerar a rota do dia com os contentores acima do limiar de aviso.'
                : 'As rotas atribuídas pelo supervisor aparecerão aqui automaticamente.'}
            </span>
          </div>
          {perfil === 'SUPERVISOR' && onGerarRota && (
            <button
              type="button"
              className="tc-btn-primary"
              disabled={aGerar || aSubmeter}
              onClick={onGerarRota}
              style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
            >
              {aGerar ? 'A gerar rota...' : 'Gerar rota'}
            </button>
          )}
        </div>
      </div>
    );
  }

  // ECRÃ: Ajustar rota (Portátil · 18 · Ajustar rota.png)
  if (modoAjustar && perfil === 'SUPERVISOR') {
    return (
      <div style={{ maxWidth: '1100px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {bannerErro}
        {bannerSucesso}
        <div>
          <h2 style={{ margin: '0 0 6px 0', color: 'var(--accent-lime)', fontSize: '20px' }}>
            {tituloRota(rotaAtiva.id)} · Em edição
          </h2>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '14px' }}>
            Defina a ordem antes de voltar à aprovação.
          </p>
        </div>

        {rotaAtiva.paragens.map((p, idx) => (
          <div key={p.contentor_id} className="tc-card" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <strong style={{ fontSize: '15px' }}>
              {p.ordem} · {p.contentor_id}
            </strong>
            <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
              {p.nivel_na_geracao !== null
                ? `${p.nivel_na_geracao.toFixed(1).replace('.', ',')}% · `
                : ''}
              {textoEstadoNivel(p.nivel_na_geracao)} · {p.zona}
            </span>
            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                type="button"
                className="tc-btn-dark"
                disabled={aSubmeter || idx === 0}
                style={{ opacity: aSubmeter || idx === 0 ? 0.45 : 1 }}
                onClick={() => moverParagem(idx, -1)}
              >
                Subir
              </button>
              <button
                type="button"
                className="tc-btn-dark"
                disabled={aSubmeter || idx === rotaAtiva.paragens.length - 1}
                style={{ opacity: aSubmeter || idx === rotaAtiva.paragens.length - 1 ? 0.45 : 1 }}
                onClick={() => moverParagem(idx, 1)}
              >
                Descer
              </button>
              <button
                type="button"
                className="tc-btn-dark"
                disabled={aSubmeter || rotaAtiva.paragens.length <= 1}
                style={{ opacity: aSubmeter || rotaAtiva.paragens.length <= 1 ? 0.45 : 1 }}
                onClick={() => removerParagem(p.contentor_id)}
              >
                Remover
              </button>
            </div>
          </div>
        ))}

        <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: 0 }}>
          Inclui todos os contentores &ge;80%. Início/fim no depósito; ordem ORS. Se ORS falhar, fallback por vizinho mais próximo e rota não otimizada.
        </p>

        <div>
          <button
            type="button"
            className="tc-btn-primary"
            disabled={aSubmeter}
            onClick={() => setModoAjustar(false)}
          >
            Guardar e voltar à aprovação
          </button>
        </div>
      </div>
    );
  }

  const recolhasFeitas = rotaAtiva.paragens.filter((p) => p.recolhido).length;
  const proximaParagem = rotaAtiva.paragens.find((p) => !p.recolhido);

  // ECRÃS: Rever rota / A minha rota / Recolha em curso
  return (
    <div style={{ maxWidth: '1100px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {bannerErro}
      {bannerSucesso}

      {/* Barra superior de seleção de rotas + botão Gerar rota para SUPERVISOR */}
      {(rotasVisiveis.length > 1 || (perfil === 'SUPERVISOR' && onGerarRota)) && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {rotasVisiveis.length > 1 &&
              rotasVisiveis.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => selecionar(r.id)}
                  className={r.id === rotaAtiva.id ? 'tc-btn-primary' : 'tc-btn-secondary'}
                  style={{ padding: '8px 14px', fontSize: '13px', whiteSpace: 'nowrap' }}
                >
                  {tituloRota(r.id)} · {r.estado}
                </button>
              ))}
          </div>

          {perfil === 'SUPERVISOR' && onGerarRota && (
            <button
              type="button"
              className="tc-btn-primary"
              disabled={aGerar || aSubmeter}
              onClick={onGerarRota}
              style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
            >
              {aGerar ? 'A gerar rota...' : 'Gerar rota'}
            </button>
          )}
        </div>
      )}

      {/* Cartão de Cabeçalho da Rota */}
      <div className="tc-card">
        <div style={{ color: 'var(--accent-lime)', fontWeight: 700, fontSize: '18px', marginBottom: '4px' }}>
          {tituloRota(rotaAtiva.id)} · {rotaAtiva.estado}
        </div>
        <div style={{ fontSize: '13px', color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
          {rotaAtiva.estado === 'EM_CURSO'
            ? `${recolhasFeitas} de ${rotaAtiva.paragens.length} recolhas · ${rotaAtiva.data}`
            : `${rotaAtiva.data} · Operador: ${rotaAtiva.operador_nome} · ${
                rotaAtiva.otimizada
                  ? 'Otimizada (ORS)'
                  : 'Não otimizada (fallback vizinho mais próximo)'
              }`}
        </div>
        {!rotaAtiva.otimizada && (
          <div style={{ fontSize: '12px', color: '#fde68a', marginTop: '6px' }}>
            Rota não otimizada — calculada por fallback de vizinho mais próximo (ORS indisponível).
          </div>
        )}
      </div>

      {/* Mapa Centrado (igual ao mockup) */}
      <div style={{ maxWidth: '640px', width: '100%', margin: '0 auto' }}>
        <div
          ref={mapContainerRef}
          style={{ width: '100%', height: '270px', borderRadius: '14px', overflow: 'hidden' }}
        />
        <div
          style={{
            textAlign: 'center',
            marginTop: '10px',
            fontSize: '14px',
            fontWeight: 600,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {rotaAtiva.distancia_estimada_km.toString().replace('.', ',')} km · {rotaAtiva.paragens.length} paragens
          {rotaAtiva.duracao_estimada_min != null
            ? ` · ${rotaAtiva.duracao_estimada_min} min`
            : ''}
        </div>
        {obterTrajeto && usarLinhasRetas && (
          <div style={{ textAlign: 'center', marginTop: '4px', fontSize: '12px', color: 'var(--text-muted)' }}>
            Trajeto aproximado (ORS indisponível)
          </div>
        )}
      </div>

      {/* Lista de Paragens (ou Cartão de Recolha Ativa quando EM_CURSO) */}
      {perfil === 'OPERADOR' && rotaAtiva.estado === 'EM_CURSO' && proximaParagem ? (
        <>
          <div className="tc-card">
            <strong style={{ fontSize: '15px', display: 'block', marginBottom: '6px' }}>
              {proximaParagem.ordem} · {proximaParagem.contentor_id} ·{' '}
              {textoEstadoNivel(proximaParagem.nivel_na_geracao)}
            </strong>
            <div style={{ fontSize: '13px', color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
              {proximaParagem.zona}
              {proximaParagem.nivel_na_geracao !== null
                ? ` · ${proximaParagem.nivel_na_geracao.toFixed(1).replace('.', ',')}%`
                : ''}
            </div>
          </div>

          <div className="tc-card">
            <strong style={{ fontSize: '15px', display: 'block', marginBottom: '4px' }}>
              Registar recolha de {proximaParagem.contentor_id}?
            </strong>
            <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
              Ao confirmar, a recolha resolve os alertas do contentor e atualiza a última recolha. A última paragem conclui a rota.
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <button
              type="button"
              className="tc-btn-primary"
              disabled={aSubmeter}
              style={{ minWidth: '260px' }}
              onClick={() =>
                onRegistarRecolha(
                  rotaAtiva.id,
                  proximaParagem.contentor_id,
                  proximaParagem.id,
                )
              }
            >
              {aSubmeter ? 'A registar recolha...' : 'Confirmar recolha'}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="tc-card" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {rotaAtiva.paragens.map((p) => (
              <div
                key={p.contentor_id}
                style={{ fontSize: '14px', fontVariantNumeric: 'tabular-nums' }}
              >
                <strong>
                  {p.ordem} · {p.contentor_id}
                </strong>{' '}
                ·{' '}
                {p.nivel_na_geracao !== null
                  ? `${p.nivel_na_geracao.toFixed(1).replace('.', ',')}% · `
                  : `${p.zona} · `}
                <span
                  style={{
                    color: p.recolhido ? 'var(--accent-lime)' : 'var(--text-secondary)',
                  }}
                >
                  {p.recolhido ? 'Recolhido ✓' : textoEstadoNivel(p.nivel_na_geracao)}
                </span>
              </div>
            ))}
            <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
              Inclui contentores &ge; limiar de aviso (80%). Início e fim no depósito; ordem ORS ou fallback por vizinho mais próximo.
            </div>
          </div>

          {/* Botões de Ação Centrados */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
            {perfil === 'SUPERVISOR' && rotaAtiva.estado === 'GERADA' && (
              <>
                <div style={{ width: '100%', maxWidth: '280px' }}>
                  <label
                    htmlFor="select-operador-rota"
                    style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '6px' }}
                  >
                    Atribuir ao operador
                  </label>
                  <select
                    id="select-operador-rota"
                    className="tc-input"
                    value={operadorIdEfetivo}
                    disabled={aSubmeter || operadores.length === 0}
                    onChange={(e) => setOperadorSelecionadoId(e.target.value)}
                  >
                    {operadores.length === 0 ? (
                      <option value="">Sem operadores ativos</option>
                    ) : (
                      operadores.map((op) => (
                        <option key={op.id} value={String(op.id)} style={{ background: 'var(--bg-dark)' }}>
                          {op.nome}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <button
                  type="button"
                  className="tc-btn-secondary"
                  disabled={aSubmeter}
                  style={{ minWidth: '280px' }}
                  onClick={() => setModoAjustar(true)}
                >
                  Ajustar ordem
                </button>
                <button
                  type="button"
                  className="tc-btn-primary"
                  disabled={aSubmeter || !operadorIdEfetivo}
                  style={{ minWidth: '280px' }}
                  onClick={() => onAprovarRota(rotaAtiva.id, Number(operadorIdEfetivo))}
                >
                  {aSubmeter ? 'A aprovar...' : 'Aprovar e atribuir'}
                </button>
              </>
            )}

            {perfil === 'OPERADOR' && rotaAtiva.estado === 'APROVADA' && (
              <button
                type="button"
                className="tc-btn-primary"
                disabled={aSubmeter}
                style={{ minWidth: '280px' }}
                onClick={() => onIniciarRota(rotaAtiva.id)}
              >
                {aSubmeter ? 'A iniciar...' : 'Iniciar rota'}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}