export type AlertaTipo =
  'CONTENTOR_QUASE_CHEIO' | 'CONTENTOR_CHEIO' | 'SENSOR_SEM_COMUNICACAO';

export type AlertaEstado = 'ATIVO' | 'RECONHECIDO' | 'RESOLVIDO';

export interface Alerta {
  id: number;
  tipo: AlertaTipo;
  estado: AlertaEstado;
  data: Date;
  descricao: string;
  contentorId: string;
  sensorId: string | null;
  reconhecidoPorId: number | null;
  resolvidoPorId: number | null;
}

// An acknowledged alert still silences new ones until the bin is collected or the alert is resolved.
export const ESTADOS_ABERTOS: AlertaEstado[] = ['ATIVO', 'RECONHECIDO'];

// What the repository knows about the container inside the reading's transaction.
export interface EstadoContentor {
  maisNova: boolean;
  limiarAviso: number;
  limiarCritico: number;
  ultimaRecolha: Date | null;
  tiposAbertos: AlertaTipo[];
}

export interface NovoAlerta {
  tipo: AlertaTipo;
  descricao: string;
}

export type DecidirAlertas = (estado: EstadoContentor) => NovoAlerta[];

export interface LeituraAvaliada {
  contentorId: string;
  nivelEnchimento: number;
  dataHora: Date;
}

// The fill-level alert types, each with the container threshold that opens it.
const REGRAS_ENCHIMENTO: {
  tipo: AlertaTipo;
  campo: 'limiarAviso' | 'limiarCritico';
  nome: string;
}[] = [
  {
    tipo: 'CONTENTOR_QUASE_CHEIO',
    campo: 'limiarAviso',
    nome: 'limiar de aviso',
  },
  { tipo: 'CONTENTOR_CHEIO', campo: 'limiarCritico', nome: 'limiar crítico' },
];
const TIPOS_ENCHIMENTO = REGRAS_ENCHIMENTO.map((r) => r.tipo);

export function avaliarAlertas(
  leitura: LeituraAvaliada,
  estado: EstadoContentor,
): NovoAlerta[] {
  // Late readings (out of order, or from before the last collection) must not open alerts for a bin that was emptied.
  if (!estado.maisNova) return [];
  if (estado.ultimaRecolha && leitura.dataHora <= estado.ultimaRecolha)
    return [];

  const nivel = leitura.nivelEnchimento;
  return REGRAS_ENCHIMENTO.map((r) => ({ ...r, limiar: estado[r.campo] }))
    .filter((r) => nivel >= r.limiar && !estado.tiposAbertos.includes(r.tipo))
    .map((r) => ({
      tipo: r.tipo,
      descricao: `${leitura.contentorId} atingiu ${nivel.toFixed(1)}% (${r.nome} ${r.limiar}%).`,
    }));
}

export interface EstadoRecolha {
  ultimaRecolha: Date | null;
  abertos: Pick<Alerta, 'id' | 'tipo'>[];
}

export interface DecisaoRecolha {
  ultimaRecolha: Date | null;
  fechar: number[];
}

// A collection empties the bin: its fill-level alerts close, a silent sensor stays flagged.
export function decidirRecolha(
  dataHora: Date,
  estado: EstadoRecolha,
): DecisaoRecolha {
  // Only moves forward: a late or repeated event must not let older readings through again.
  const ultimaRecolha =
    estado.ultimaRecolha && estado.ultimaRecolha > dataHora
      ? estado.ultimaRecolha
      : dataHora;
  return {
    ultimaRecolha,
    fechar: estado.abertos
      .filter((a) => TIPOS_ENCHIMENTO.includes(a.tipo))
      .map((a) => a.id),
  };
}

export function alertaParaEvento(alerta: Alerta) {
  return {
    id: alerta.id,
    tipo: alerta.tipo,
    estado: alerta.estado,
    data: alerta.data.toISOString(),
    descricao: alerta.descricao,
    contentor_id: alerta.contentorId,
    sensor_id: alerta.sensorId,
    reconhecido_por_id: alerta.reconhecidoPorId,
    resolvido_por_id: alerta.resolvidoPorId,
  };
}
