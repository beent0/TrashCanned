import { Publicador } from './publicador';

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
  abertos: Pick<Alerta, 'id' | 'tipo'>[];
}

export interface NovoAlerta {
  tipo: AlertaTipo;
  descricao: string;
}

export interface DecisaoLeitura {
  criar: NovoAlerta[];
  fechar: number[];
}

export type DecidirAlertas = (estado: EstadoContentor) => DecisaoLeitura;

export interface LeituraAvaliada {
  contentorId: string;
  nivelEnchimento: number;
  dataHora: Date;
}

const TIPOS_ENCHIMENTO: AlertaTipo[] = [
  'CONTENTOR_QUASE_CHEIO',
  'CONTENTOR_CHEIO',
];

export function avaliarAlertas(
  leitura: LeituraAvaliada,
  estado: EstadoContentor,
): DecisaoLeitura {
  // A late reading says nothing about the sensor now: it neither closes nor opens anything.
  if (!estado.maisNova) return { criar: [], fechar: [] };

  // The newest reading proves the sensor is talking again.
  const fechar = estado.abertos
    .filter((a) => a.tipo === 'SENSOR_SEM_COMUNICACAO')
    .map((a) => a.id);

  // Readings from before the last collection must not open alerts for a bin that was emptied.
  if (estado.ultimaRecolha && leitura.dataHora <= estado.ultimaRecolha)
    return { criar: [], fechar };

  const nivel = leitura.nivelEnchimento;
  const criar: NovoAlerta[] = [];
  const descricao = (nome: string, limiar: number) =>
    `${leitura.contentorId} atingiu ${nivel.toFixed(1)}% (${nome} ${limiar}%).`;
  // Fill alerts escalate: one per container, and an open CHEIO never regresses to QUASE_CHEIO.
  if (nivel >= estado.limiarCritico) {
    if (!estado.abertos.some((a) => a.tipo === 'CONTENTOR_CHEIO'))
      criar.push({
        tipo: 'CONTENTOR_CHEIO',
        descricao: descricao('limiar crítico', estado.limiarCritico),
      });
    fechar.push(
      ...estado.abertos
        .filter((a) => a.tipo === 'CONTENTOR_QUASE_CHEIO')
        .map((a) => a.id),
    );
  } else if (
    nivel >= estado.limiarAviso &&
    !estado.abertos.some((a) => TIPOS_ENCHIMENTO.includes(a.tipo))
  )
    criar.push({
      tipo: 'CONTENTOR_QUASE_CHEIO',
      descricao: descricao('limiar de aviso', estado.limiarAviso),
    });
  return { criar, fechar };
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

// Publishes each alert in the REST Alerta shape, in order; callers do it after COMMIT.
export async function publicarAlertas(
  publicador: Publicador,
  topico: string,
  alertas: Alerta[],
): Promise<void> {
  for (const alerta of alertas) {
    await publicador.publicar(topico, alertaParaEvento(alerta));
  }
}
