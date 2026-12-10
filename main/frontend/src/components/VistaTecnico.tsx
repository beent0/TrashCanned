import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import type { Calibracao, Contentor, EstadoSensor, Sensor } from '../types/trashcanned';

interface VistaTecnicoProps {
  token: string;
  contentores: Contentor[];
  sensorInicialId?: string | null;
  onLimparSensorInicial?: () => void;
  onSessaoExpirada: () => void;
}

interface SensorApi {
  id: string;
  tipo?: string;
  contentor_id?: string | null;
  estado: EstadoSensor;
  ultima_comunicacao?: string | null;
  ultima_calibracao?: string | null;
}

const SENSORES_MOCK: Sensor[] = [
  {
    id: 'SNS-0042',
    tipo: 'Volume',
    contentor_id: 'CNT-001',
    estado: 'FUNCIONAL',
    ultima_comunicacao: '2026-12-09T20:45:00Z',
    ultima_calibracao: '2026-11-15T10:30:00Z',
    calibracoes: [
      {
        id: 'CAL-101',
        sensor_id: 'SNS-0042',
        data_calibracao: '2026-11-15T10:30:00Z',
        leitura_referencia: 50.0,
        correcao_pp: -1.2,
        observacoes: 'Ajuste preventivo após limpeza do contentor.',
        tecnico_nome: 'Técnico Local',
      },
    ],
  },
  {
    id: 'SNS-0043',
    tipo: 'Volume',
    contentor_id: 'CNT-002',
    estado: 'AVARIADO',
    ultima_comunicacao: '2026-12-08T14:12:00Z',
    ultima_calibracao: '2026-10-02T09:00:00Z',
    calibracoes: [],
  },
  {
    id: 'SNS-0044',
    tipo: 'Volume',
    contentor_id: 'CNT-003',
    estado: 'SEM_COMUNICACAO',
    ultima_comunicacao: '2026-12-07T03:20:00Z',
    ultima_calibracao: null,
    calibracoes: [],
  },
];

interface CalibracaoApi {
  id: number;
  sensor_id: string;
  tecnico_nome: string;
  data: string;
  leitura_referencia: number;
  correcao_pp: number;
  observacoes: string | null;
}

function paraCalibracao(c: CalibracaoApi): Calibracao {
  return {
    id: String(c.id),
    sensor_id: c.sensor_id,
    data_calibracao: c.data,
    leitura_referencia: c.leitura_referencia,
    correcao_pp: c.correcao_pp,
    observacoes: c.observacoes ?? undefined,
    tecnico_nome: c.tecnico_nome,
  };
}

async function mensagemErro(res: Response, generica: string): Promise<string> {
  const corpo = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
  const message = corpo?.message;
  return (Array.isArray(message) ? message.join(' ') : message) || generica;
}

function formatarDataHora(iso: string | null): string {
  if (!iso) return 'Nunca calibrado';
  return new Date(iso).toLocaleString('pt-PT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function obterDataHoraLocalInput(): string {
  const agora = new Date();
  const local = new Date(agora.getTime() - agora.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function corEstadoSensor(estado: EstadoSensor): string {
  if (estado === 'FUNCIONAL') return 'var(--accent-lime)';
  if (estado === 'AVARIADO') return '#fca5a5';
  return '#fde047';
}

export function VistaTecnico({
  token,
  contentores,
  sensorInicialId,
  onLimparSensorInicial,
  onSessaoExpirada,
}: VistaTecnicoProps) {
  const isOffline = token === 'modo-offline';

  const [sensores, setSensores] = useState<Sensor[]>(SENSORES_MOCK);
  const [aCarregar, setACarregar] = useState<boolean>(false);
  const [erro, setErro] = useState<string | null>(null);
  const [filtroEstado, setFiltroEstado] = useState<'TODOS' | EstadoSensor>('TODOS');
  const [pesquisa, setPesquisa] = useState<string>('');

  // Modal de Calibração (Portátil · 22)
  const [sensorModalId, setSensorModalId] = useState<string | null>(null);
  const [dataCalibracao, setDataCalibracao] = useState<string>(() => obterDataHoraLocalInput());
  const [leituraReferencia, setLeituraReferencia] = useState<string>('50');
  const [correcaoPp, setCorrecaoPp] = useState<string>('0');
  const [observacoes, setObservacoes] = useState<string>('');
  const [aSubmeter, setASubmeter] = useState<boolean>(false);
  const [feedbackCalibracao, setFeedbackCalibracao] = useState<string | null>(null);

  const sensorSelecionado = useMemo(
    () => sensores.find((s) => s.id === sensorModalId) ?? null,
    [sensores, sensorModalId],
  );

  const carregarSensores = useCallback(async () => {
    if (isOffline) {
      setSensores(SENSORES_MOCK);
      return;
    }

    setACarregar(true);
    try {
      const res = await fetch('/api/v1/exp/sensores', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onSessaoExpirada();
        return;
      }
      if (!res.ok) {
        setErro('Erro ao carregar a lista de dispositivos.');
        return;
      }
      const dados = (await res.json()) as SensorApi[] | { items: SensorApi[] };
      const lista = Array.isArray(dados) ? dados : dados.items ?? [];

      const mapeados: Sensor[] = lista.map((item) => {
        const contentorAssociado = contentores.find((c) => c.sensor_id === item.id);
        return {
          id: item.id,
          tipo: item.tipo ?? 'Volume',
          contentor_id: item.contentor_id ?? contentorAssociado?.id ?? null,
          estado: item.estado,
          ultima_comunicacao: item.ultima_comunicacao ?? new Date().toISOString(),
          ultima_calibracao: item.ultima_calibracao ?? null,
          calibracoes: [],
        };
      });

      setSensores(mapeados);
      setErro(null);
    } catch {
      setErro('Sem ligação à API ao carregar dispositivos.');
    } finally {
      setACarregar(false);
    }
  }, [isOffline, token, contentores, onSessaoExpirada]);

  useEffect(() => {
    void carregarSensores();
  }, [carregarSensores]);

  const abrirModalCalibracao = useCallback(
    async (sensor: Sensor) => {
      setSensorModalId(sensor.id);
      setDataCalibracao(obterDataHoraLocalInput());
      setLeituraReferencia('50');
      setCorrecaoPp('0');
      setObservacoes('');
      setFeedbackCalibracao(null);
      setErro(null);

      if (!isOffline) {
        try {
          const res = await fetch(`/api/v1/exp/sensores/${sensor.id}/calibracoes`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.status === 401) {
            onSessaoExpirada();
            return;
          }
          if (res.ok) {
            const historico = ((await res.json()) as CalibracaoApi[]).map(paraCalibracao);
            setSensores((prev) =>
              prev.map((s) => (s.id === sensor.id ? { ...s, calibracoes: historico } : s)),
            );
          } else {
            setErro(await mensagemErro(res, 'Não foi possível carregar o histórico de calibrações.'));
          }
        } catch {
          setErro('Sem ligação à API ao carregar o histórico de calibrações.');
        }
      }
    },
    [isOffline, token, onSessaoExpirada],
  );

  useEffect(() => {
    if (!sensorInicialId || sensores.length === 0) return;
    const alvo = sensores.find((s) => s.id === sensorInicialId);
    if (alvo) {
      void abrirModalCalibracao(alvo);
    }
    onLimparSensorInicial?.();
  }, [sensorInicialId, sensores, abrirModalCalibracao, onLimparSensorInicial]);

  async function alterarEstadoSensor(sensorId: string, novoEstado: 'FUNCIONAL' | 'AVARIADO') {
    setErro(null);
    setSensores((prev) =>
      prev.map((s) => (s.id === sensorId ? { ...s, estado: novoEstado } : s)),
    );

    if (isOffline) return;

    try {
      const res = await fetch(`/api/v1/exp/sensores/${sensorId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ estado: novoEstado }),
      });
      if (res.status === 401) {
        onSessaoExpirada();
        return;
      }
      if (!res.ok) {
        setErro('Não foi possível atualizar o estado do sensor.');
        void carregarSensores();
      }
    } catch {
      setErro('Sem ligação à API ao atualizar o estado do sensor.');
      void carregarSensores();
    }
  }

  async function submeterCalibracao(e: FormEvent) {
    e.preventDefault();
    if (!sensorSelecionado) return;

    const leituraNum = Number(leituraReferencia);
    const correcaoNum = Number(correcaoPp);

    if (Number.isNaN(leituraNum) || leituraNum < 0 || leituraNum > 100) {
      setErro('A leitura de referência deve situar-se entre 0% e 100%.');
      return;
    }
    if (Number.isNaN(correcaoNum)) {
      setErro('Indique um valor numérico válido para a correção (p.p.).');
      return;
    }

    setASubmeter(true);
    setErro(null);

    let novaCalibracao: Calibracao = {
      id: `CAL-${Date.now()}`,
      sensor_id: sensorSelecionado.id,
      data_calibracao: new Date(dataCalibracao).toISOString(),
      leitura_referencia: leituraNum,
      correcao_pp: correcaoNum,
      observacoes: observacoes.trim() || undefined,
      tecnico_nome: isOffline ? 'Técnico (Simulado)' : 'Técnico',
    };

    if (!isOffline) {
      try {
        const res = await fetch(`/api/v1/exp/sensores/${sensorSelecionado.id}/calibracoes`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            data: novaCalibracao.data_calibracao,
            leitura_referencia: novaCalibracao.leitura_referencia,
            correcao_pp: novaCalibracao.correcao_pp,
            observacoes: novaCalibracao.observacoes,
          }),
        });
        if (res.status === 401) {
          setASubmeter(false);
          onSessaoExpirada();
          return;
        }
        if (!res.ok) {
          setErro(await mensagemErro(res, 'Não foi possível registar a calibração.'));
          setASubmeter(false);
          return;
        }
        novaCalibracao = paraCalibracao((await res.json()) as CalibracaoApi);
      } catch {
        setErro('Sem ligação à API ao registar a calibração.');
        setASubmeter(false);
        return;
      }
    }

    setSensores((prev) =>
      prev.map((s) =>
        s.id === sensorSelecionado.id
          ? {
              ...s,
              ultima_calibracao: novaCalibracao.data_calibracao,
              // The form sends no novo_estado, so the server marks the sensor FUNCIONAL.
              estado: 'FUNCIONAL',
              calibracoes: [novaCalibracao, ...(s.calibracoes ?? [])],
            }
          : s,
      ),
    );

    setASubmeter(false);
    setFeedbackCalibracao('Calibração registada com sucesso.');
    setObservacoes('');
  }

  function descricaoContentor(contentorId: string | null): string {
    if (!contentorId) return 'Sem contentor associado';
    const c = contentores.find((item) => item.id === contentorId);
    return c ? `${c.id} · ${c.zona}` : contentorId;
  }

  const sensoresFiltrados = useMemo(() => {
    const termo = pesquisa.trim().toLowerCase();
    return sensores.filter((s) => {
      const passaEstado = filtroEstado === 'TODOS' || s.estado === filtroEstado;
      const passaTexto =
        !termo ||
        s.id.toLowerCase().includes(termo) ||
        (s.contentor_id && s.contentor_id.toLowerCase().includes(termo));
      return passaEstado && passaTexto;
    });
  }, [sensores, filtroEstado, pesquisa]);

  return (
    <div style={{ maxWidth: '1100px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* Barra de pesquisa e filtros */}
      <div
        className="tc-card"
        style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}
      >
        <input
          className="tc-input"
          type="text"
          placeholder="Pesquisar por ID do sensor (ex: SNS-0042) ou contentor..."
          value={pesquisa}
          onChange={(e) => setPesquisa(e.target.value)}
          style={{ flex: '1 1 260px' }}
        />

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {(['TODOS', 'FUNCIONAL', 'AVARIADO', 'SEM_COMUNICACAO'] as const).map((est) => (
            <button
              key={est}
              type="button"
              onClick={() => setFiltroEstado(est)}
              className={filtroEstado === est ? 'tc-btn-primary' : 'tc-btn-dark'}
              style={{ padding: '8px 14px', fontSize: '13px' }}
            >
              {est === 'TODOS' ? 'Todos' : est.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      {erro && <p style={{ color: '#fca5a5', margin: 0, fontSize: '14px' }}>{erro}</p>}

      <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
        {sensoresFiltrados.length} dispositivo(s) · estado operacional e calibração
      </div>

      {/* Lista de Sensores */}
      {aCarregar ? (
        <div className="tc-card">
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>A carregar dispositivos...</p>
        </div>
      ) : sensoresFiltrados.length === 0 ? (
        <div className="tc-card">
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
            Nenhum sensor encontrado para os filtros aplicados.
          </p>
        </div>
      ) : (
        sensoresFiltrados.map((sensor) => (
          <div
            key={sensor.id}
            className="tc-card"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '16px',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <strong style={{ fontSize: '16px' }}>{sensor.id}</strong>
                <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  Tipo: {sensor.tipo}
                </span>
                <span
                  style={{
                    fontSize: '12px',
                    fontWeight: 700,
                    color: corEstadoSensor(sensor.estado),
                  }}
                >
                  · {sensor.estado.replace('_', ' ')}
                </span>
              </div>

              <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                Contentor associado: {descricaoContentor(sensor.contentor_id)}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Última comunicação: {formatarDataHora(sensor.ultima_comunicacao)} · Última calibração:{' '}
                {formatarDataHora(sensor.ultima_calibracao)}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
              <select
                aria-label={`Estado operacional de ${sensor.id}`}
                value={sensor.estado === 'SEM_COMUNICACAO' ? '' : sensor.estado}
                onChange={(e) =>
                  void alterarEstadoSensor(sensor.id, e.target.value as 'FUNCIONAL' | 'AVARIADO')
                }
                style={{
                  background: 'var(--bg-dark)',
                  color: '#fff',
                  border: '1px solid var(--border-subtle)',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                {sensor.estado === 'SEM_COMUNICACAO' && (
                  <option value="" disabled>
                    Sem comunicação
                  </option>
                )}
                <option value="FUNCIONAL">Funcional</option>
                <option value="AVARIADO">Avariado</option>
              </select>

              <button
                type="button"
                className="tc-btn-primary"
                onClick={() => void abrirModalCalibracao(sensor)}
              >
                Registar calibração
              </button>
            </div>
          </div>
        ))
      )}

      {/* Modal Registar Calibração (Portátil · 22) */}
      {sensorSelecionado && (
        <div
          onClick={() => setSensorModalId(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            zIndex: 2500,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="tc-card"
            style={{
              width: '100%',
              maxWidth: '560px',
              maxHeight: '90vh',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: '20px' }}>Registar calibração</h2>
                <div className="tc-subtitle-caps" style={{ marginTop: '4px' }}>
                  SENSOR {sensorSelecionado.id} · {sensorSelecionado.tipo.toUpperCase()}
                </div>
              </div>
              <button
                type="button"
                className="tc-btn-dark"
                onClick={() => setSensorModalId(null)}
                style={{ padding: '6px 12px' }}
              >
                Fechar
              </button>
            </div>

            {/* Dados de leitura apenas */}
            <div
              style={{
                background: 'var(--bg-dark)',
                padding: '12px 14px',
                borderRadius: '8px',
                fontSize: '13px',
                color: 'var(--text-secondary)',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
              }}
            >
              <div>
                <strong style={{ color: '#fff' }}>Contentor:</strong>{' '}
                {descricaoContentor(sensorSelecionado.contentor_id)}
              </div>
              <div>
                <strong style={{ color: '#fff' }}>Última calibração:</strong>{' '}
                {formatarDataHora(sensorSelecionado.ultima_calibracao)}
              </div>
            </div>

            {feedbackCalibracao && (
              <p style={{ color: 'var(--accent-lime)', margin: 0, fontSize: '14px', fontWeight: 600 }}>
                {feedbackCalibracao}
              </p>
            )}

            <form onSubmit={submeterCalibracao} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>
                  Data da calibração
                </label>
                <input
                  className="tc-input"
                  type="datetime-local"
                  value={dataCalibracao}
                  onChange={(e) => setDataCalibracao(e.target.value)}
                  required
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>
                    Leitura de referência (0–100%)
                  </label>
                  <input
                    className="tc-input"
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    value={leituraReferencia}
                    onChange={(e) => setLeituraReferencia(e.target.value)}
                    required
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>
                    Correção a aplicar (p.p.)
                  </label>
                  <input
                    className="tc-input"
                    type="number"
                    step="0.1"
                    placeholder="Ex: -1.5 ou +0.2"
                    value={correcaoPp}
                    onChange={(e) => setCorrecaoPp(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>
                  Observações técnicas (opcional)
                </label>
                <textarea
                  className="tc-input"
                  rows={3}
                  placeholder="Notas sobre o estado físico do sensor ou desvios observados..."
                  value={observacoes}
                  onChange={(e) => setObservacoes(e.target.value)}
                  style={{ resize: 'vertical', fontFamily: 'inherit' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '4px' }}>
                <button
                  type="button"
                  className="tc-btn-secondary"
                  onClick={() => setSensorModalId(null)}
                >
                  Cancelar
                </button>
                <button type="submit" disabled={aSubmeter} className="tc-btn-primary">
                  {aSubmeter ? 'A guardar...' : 'Guardar calibração'}
                </button>
              </div>
            </form>

            {/* Histórico de Calibrações */}
            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '14px' }}>
              <strong style={{ display: 'block', fontSize: '14px', marginBottom: '10px' }}>
                Histórico de calibrações
              </strong>

              {!sensorSelecionado.calibracoes || sensorSelecionado.calibracoes.length === 0 ? (
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-secondary)' }}>
                  Sem calibrações registadas para este sensor.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {sensorSelecionado.calibracoes.map((cal) => (
                    <div
                      key={cal.id}
                      style={{
                        background: 'var(--bg-dark)',
                        padding: '10px 12px',
                        borderRadius: '8px',
                        fontSize: '13px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                        <span>{formatarDataHora(cal.data_calibracao)}</span>
                        <span style={{ color: 'var(--accent-lime)' }}>
                          Ref: {cal.leitura_referencia}% ·{' '}
                          {cal.correcao_pp > 0 ? `+${cal.correcao_pp}` : cal.correcao_pp} p.p.
                        </span>
                      </div>
                      {cal.observacoes && (
                        <div style={{ marginTop: '4px', color: 'var(--text-secondary)', fontSize: '12px' }}>
                          {cal.observacoes}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}