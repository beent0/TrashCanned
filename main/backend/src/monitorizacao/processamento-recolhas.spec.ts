import { Logger } from '@nestjs/common';
import { Publicador } from './ingestao-leituras';
import { Alerta, AlertaEstado, AlertaTipo, ESTADOS_ABERTOS } from './alertas';
import {
  DecidirRecolha,
  ProcessamentoRecolhas,
  RecolhasRepository,
  ResultadoRegistarRecolha,
} from './processamento-recolhas';

class RepositorioMemoria extends RecolhasRepository {
  contentores = new Map<string, { ultimaRecolha: Date | null }>([
    ['CNT-MIR-004', { ultimaRecolha: null }],
  ]);
  alertas: Alerta[] = [];
  falha = false;

  registarRecolha(
    contentorId: string,
    decidir: DecidirRecolha,
  ): Promise<ResultadoRegistarRecolha> {
    if (this.falha) return Promise.reject(new Error('db em baixo'));
    const copia = this.contentores.get(contentorId);
    if (!copia) return Promise.resolve({ desconhecido: true });
    const decisao = decidir({
      ultimaRecolha: copia.ultimaRecolha,
      abertos: this.alertas.filter(
        (a) =>
          a.contentorId === contentorId && ESTADOS_ABERTOS.includes(a.estado),
      ),
    });
    copia.ultimaRecolha = decisao.ultimaRecolha;
    const alertasFechados = this.alertas.filter((a) =>
      decisao.fechar.includes(a.id),
    );
    alertasFechados.forEach((a) => {
      a.estado = 'RESOLVIDO';
      a.resolvidoPorId = null;
    });
    return Promise.resolve({ desconhecido: false, alertasFechados });
  }
}

class PublicadorGravador extends Publicador {
  publicados: { topico: string; objeto: unknown }[] = [];
  publicar(topico: string, objeto: unknown) {
    this.publicados.push({ topico, objeto });
    return Promise.resolve();
  }
}

const TOPICO = 'eventos/recolha/registada';
const msg = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    recolha_id: 88,
    rota_id: 18,
    paragem_id: 51,
    contentor_id: 'CNT-MIR-004',
    sensor_id: 'SNS-SIM-001',
    data_hora: '2026-06-01T14:25:00Z',
    ...extra,
  });

let proximoId = 1;
const alerta = (
  tipo: AlertaTipo,
  estado: AlertaEstado = 'ATIVO',
  contentorId = 'CNT-MIR-004',
): Alerta => ({
  id: proximoId++,
  tipo,
  estado,
  data: new Date('2026-06-01T12:00:00Z'),
  descricao: `${tipo} anterior`,
  contentorId,
  sensorId: null,
  reconhecidoPorId: estado === 'RECONHECIDO' ? 7 : null,
  resolvidoPorId: null,
});

describe('ProcessamentoRecolhas.processarRecolha', () => {
  let repo: RepositorioMemoria;
  let pub: PublicadorGravador;
  let recolhas: ProcessamentoRecolhas;

  beforeAll(() => {
    Logger.overrideLogger(false);
  });
  beforeEach(() => {
    proximoId = 1;
    repo = new RepositorioMemoria();
    pub = new PublicadorGravador();
    recolhas = new ProcessamentoRecolhas(repo, pub);
  });

  it('fecha os alertas de enchimento abertos e publica cada um', async () => {
    repo.alertas.push(
      alerta('CONTENTOR_QUASE_CHEIO'),
      alerta('CONTENTOR_CHEIO', 'RECONHECIDO'),
      alerta('SENSOR_SEM_COMUNICACAO'),
    );
    const r = await recolhas.processarRecolha(TOPICO, Buffer.from(msg()));
    expect(r).toEqual({ tipo: 'registada', alertasFechados: 2 });
    expect(pub.publicados).toEqual([
      {
        topico: 'eventos/alerta/atualizado',
        objeto: {
          id: 1,
          tipo: 'CONTENTOR_QUASE_CHEIO',
          estado: 'RESOLVIDO',
          data: '2026-06-01T12:00:00.000Z',
          descricao: 'CONTENTOR_QUASE_CHEIO anterior',
          contentor_id: 'CNT-MIR-004',
          sensor_id: null,
          reconhecido_por_id: null,
          resolvido_por_id: null,
        },
      },
      {
        topico: 'eventos/alerta/atualizado',
        objeto: {
          id: 2,
          tipo: 'CONTENTOR_CHEIO',
          estado: 'RESOLVIDO',
          data: '2026-06-01T12:00:00.000Z',
          descricao: 'CONTENTOR_CHEIO anterior',
          contentor_id: 'CNT-MIR-004',
          sensor_id: null,
          reconhecido_por_id: 7,
          resolvido_por_id: null,
        },
      },
    ]);
    expect(repo.alertas[2].estado).toBe('ATIVO');
  });

  const ultimaRecolha = () =>
    repo.contentores.get('CNT-MIR-004')!.ultimaRecolha;

  it('guarda a data da recolha como última recolha', async () => {
    await recolhas.processarRecolha(TOPICO, msg());
    expect(ultimaRecolha()).toEqual(new Date('2026-06-01T14:25:00Z'));
  });

  it('uma recolha mais antiga não recua a última recolha', async () => {
    await recolhas.processarRecolha(TOPICO, msg());
    await recolhas.processarRecolha(
      TOPICO,
      msg({ data_hora: '2026-06-01T08:00:00Z' }),
    );
    expect(ultimaRecolha()).toEqual(new Date('2026-06-01T14:25:00Z'));
  });

  it('a mesma recolha entregue duas vezes não fecha nem publica nada', async () => {
    repo.alertas.push(alerta('CONTENTOR_CHEIO'));
    await recolhas.processarRecolha(TOPICO, msg());
    pub.publicados = [];
    const r = await recolhas.processarRecolha(TOPICO, msg());
    expect(r).toEqual({ tipo: 'registada', alertasFechados: 0 });
    expect(pub.publicados).toEqual([]);
  });

  describe('eventos inválidos', () => {
    const invalida = async (payload: string, motivo: RegExp) => {
      repo.alertas.push(alerta('CONTENTOR_CHEIO'));
      const r = await recolhas.processarRecolha(TOPICO, payload);
      expect(r).toMatchObject({ tipo: 'invalida' });
      expect((r as { motivo: string }).motivo).toMatch(motivo);
      expect(ultimaRecolha()).toBeNull();
      expect(repo.alertas[0].estado).toBe('ATIVO');
      expect(pub.publicados).toEqual([]);
    };

    it('JSON inválido', () => invalida('{nao json', /JSON/));
    it('JSON que não é objeto', () => invalida('"x"', /objeto/));
    it('sem contentor_id', () =>
      invalida(msg({ contentor_id: undefined }), /contentor_id/));
    it('contentor_id vazio', () =>
      invalida(msg({ contentor_id: '' }), /contentor_id/));
    it('contentor_id numérico', () =>
      invalida(msg({ contentor_id: 7 }), /contentor_id/));
    it('sem data_hora', () =>
      invalida(msg({ data_hora: undefined }), /data_hora/));
    it('data_hora sem fuso', () =>
      invalida(msg({ data_hora: '2026-06-01T14:25:00' }), /data_hora/));
    it('contentor desconhecido', () =>
      invalida(msg({ contentor_id: 'CNT-NAO-EXISTE' }), /desconhecido/));
  });

  it('propaga erros do repositório para a recolha não ser confirmada', async () => {
    repo.falha = true;
    await expect(recolhas.processarRecolha(TOPICO, msg())).rejects.toThrow(
      'db em baixo',
    );
    expect(pub.publicados).toEqual([]);
  });
});
