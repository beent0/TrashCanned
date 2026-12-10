import { Logger } from '@nestjs/common';
import {
  Alerta,
  AlertaEstado,
  AlertaTipo,
  DecidirAlertas,
  ESTADOS_ABERTOS,
} from './alertas';
import {
  CopiaSensor,
  IngestaoLeituras,
  LeiturasRepository,
  NovaLeitura,
  ResultadoGuardar,
} from './ingestao-leituras';
import { Publicador } from './publicador';

class RepositorioMemoria extends LeiturasRepository {
  copia: CopiaSensor | null = {
    contentorId: 'Dumpster_01',
    sensorId: 'SNS-SIM-001',
    sensorAssociadoEm: new Date('2026-01-01T00:00:00Z'),
    correcaoPp: 0,
    ultimaComunicacao: null,
  };
  leituras: {
    sensorId: string;
    dataHora: Date;
    nivelMedido: number;
    nivelEnchimento: number;
  }[] = [];
  nivelAtual = 0;
  limiarAviso = 80;
  limiarCritico = 95;
  ultimaRecolha: Date | null = null;
  alertas: Alerta[] = [];
  falha = false;

  encontrarCopiaPorSensor(sensorId: string) {
    if (this.falha) return Promise.reject(new Error('db em baixo'));
    return Promise.resolve(
      this.copia?.sensorId === sensorId ? this.copia : null,
    );
  }

  guardarLeitura(
    l: NovaLeitura,
    decidir: DecidirAlertas,
  ): Promise<ResultadoGuardar> {
    if (
      this.leituras.some(
        (x) => x.sensorId === l.sensorId && +x.dataHora === +l.dataHora,
      )
    ) {
      return Promise.resolve({ duplicada: true });
    }
    this.leituras.push(l);
    const copia = this.copia!;
    const maisNova =
      !copia.ultimaComunicacao || l.dataHora > copia.ultimaComunicacao;
    const nivelMudou = maisNova && l.nivelEnchimento !== this.nivelAtual;
    if (maisNova) {
      copia.ultimaComunicacao = l.dataHora;
      this.nivelAtual = l.nivelEnchimento;
    }
    const decisao = decidir({
      maisNova,
      limiarAviso: this.limiarAviso,
      limiarCritico: this.limiarCritico,
      ultimaRecolha: this.ultimaRecolha,
      abertos: this.alertas.filter(
        (a) =>
          a.contentorId === l.contentorId && ESTADOS_ABERTOS.includes(a.estado),
      ),
    });
    const alertasFechados = this.alertas.filter((a) =>
      decisao.fechar.includes(a.id),
    );
    alertasFechados.forEach((a) => {
      a.estado = 'RESOLVIDO';
      a.resolvidoPorId = null;
    });
    const alertasCriados = decisao.criar.map((n) => {
      const alerta: Alerta = {
        id: this.alertas.length + 1,
        tipo: n.tipo,
        estado: 'ATIVO',
        data: new Date('2026-06-01T12:00:00Z'),
        descricao: n.descricao,
        contentorId: l.contentorId,
        sensorId: null,
        reconhecidoPorId: null,
        resolvidoPorId: null,
      };
      this.alertas.push(alerta);
      return alerta;
    });
    return Promise.resolve({
      duplicada: false,
      nivelMudou,
      alertasCriados,
      alertasFechados,
    });
  }
}

class PublicadorGravador extends Publicador {
  publicados: { topico: string; objeto: unknown }[] = [];
  publicar(topico: string, objeto: unknown) {
    this.publicados.push({ topico, objeto });
    return Promise.resolve();
  }
}

const TOPICO = 'sensores/SNS-SIM-001/leitura';
const agora = () => new Date().toISOString();
const msg = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    sensor_id: 'SNS-SIM-001',
    nivel_enchimento: 50,
    data_hora: agora(),
    ...extra,
  });

describe('IngestaoLeituras.processarLeitura', () => {
  let repo: RepositorioMemoria;
  let pub: PublicadorGravador;
  let ingestao: IngestaoLeituras;

  beforeAll(() => {
    Logger.overrideLogger(false);
  });
  beforeEach(() => {
    repo = new RepositorioMemoria();
    pub = new PublicadorGravador();
    ingestao = new IngestaoLeituras(repo, pub);
  });

  it('guarda a leitura válida e publica o evento de nível', async () => {
    const dataHora = '2026-06-01T10:00:00.000Z';
    const r = await ingestao.processarLeitura(
      TOPICO,
      Buffer.from(msg({ data_hora: dataHora })),
    );
    expect(r).toEqual({ tipo: 'guardada', nivelMudou: true });
    expect(repo.leituras).toHaveLength(1);
    expect(pub.publicados).toEqual([
      {
        topico: 'eventos/nivel/atualizado',
        objeto: {
          contentor_id: 'Dumpster_01',
          sensor_id: 'SNS-SIM-001',
          nivel_enchimento: 50,
          data_hora: dataHora,
        },
      },
    ]);
  });

  it.each([
    [98, 5, 100],
    [3, -5, 0],
    [50, 2.5, 52.5],
  ])(
    'corrige %d com %d pp para %d, guardando também o valor medido',
    async (medido, correcao, esperado) => {
      repo.copia!.correcaoPp = correcao;
      await ingestao.processarLeitura(
        TOPICO,
        msg({ nivel_enchimento: medido }),
      );
      expect(repo.leituras[0]).toMatchObject({
        nivelMedido: medido,
        nivelEnchimento: esperado,
      });
    },
  );

  it('guarda leitura mais recente com o mesmo nível sem publicar', async () => {
    await ingestao.processarLeitura(
      TOPICO,
      msg({ data_hora: '2026-06-01T10:00:00Z' }),
    );
    pub.publicados = [];
    const r = await ingestao.processarLeitura(
      TOPICO,
      msg({ data_hora: '2026-06-01T11:00:00Z' }),
    );
    expect(r).toEqual({ tipo: 'guardada', nivelMudou: false });
    expect(repo.leituras).toHaveLength(2);
    expect(pub.publicados).toEqual([]);
  });

  it('guarda leitura mais antiga sem mover o nível nem publicar', async () => {
    await ingestao.processarLeitura(
      TOPICO,
      msg({ data_hora: '2026-06-01T10:00:00Z' }),
    );
    pub.publicados = [];
    const r = await ingestao.processarLeitura(
      TOPICO,
      msg({ data_hora: '2026-06-01T09:00:00Z' }),
    );
    expect(r).toEqual({ tipo: 'guardada', nivelMudou: false });
    expect(repo.leituras).toHaveLength(2);
    expect(pub.publicados).toEqual([]);
  });

  it('devolve duplicada sem publicar nada', async () => {
    await ingestao.processarLeitura(
      TOPICO,
      msg({ data_hora: '2026-06-01T10:00:00Z' }),
    );
    pub.publicados = [];
    const r = await ingestao.processarLeitura(
      TOPICO,
      msg({ data_hora: '2026-06-01T10:00:00Z' }),
    );
    expect(r).toEqual({ tipo: 'duplicada' });
    expect(pub.publicados).toEqual([]);
  });

  describe('leituras inválidas', () => {
    const invalida = async (
      topico: string,
      payload: string,
      motivo: RegExp,
    ) => {
      const r = await ingestao.processarLeitura(topico, payload);
      expect(r).toMatchObject({ tipo: 'invalida' });
      expect((r as { motivo: string }).motivo).toMatch(motivo);
      expect(repo.leituras).toEqual([]);
      expect(pub.publicados).toEqual([
        {
          topico: 'erros/leituras',
          objeto: { motivo: (r as { motivo: string }).motivo, topico, payload },
        },
      ]);
    };

    it('JSON inválido', () => invalida(TOPICO, '{nao json', /JSON/));
    it('JSON que não é objeto', () => invalida(TOPICO, '[1]', /objeto/));
    it('sem sensor_id', () =>
      invalida(TOPICO, msg({ sensor_id: undefined }), /sensor_id/));
    it('sensor_id vazio', () =>
      invalida(TOPICO, msg({ sensor_id: '' }), /sensor_id/));
    it('nível acima de 100', () =>
      invalida(TOPICO, msg({ nivel_enchimento: 100.5 }), /nivel_enchimento/));
    it('nível negativo', () =>
      invalida(TOPICO, msg({ nivel_enchimento: -1 }), /nivel_enchimento/));
    it('nível não numérico', () =>
      invalida(TOPICO, msg({ nivel_enchimento: 'NaN' }), /nivel_enchimento/));
    it('data_hora inválida', () =>
      invalida(TOPICO, msg({ data_hora: 'ontem' }), /data_hora/));
    it.each(['2026-02-31T00:00:00Z', '2026-01-01T24:00:00Z', 'Dec 5 2026'])(
      'data_hora impossível ou fora de ISO %s',
      (d) => invalida(TOPICO, msg({ data_hora: d }), /data_hora/),
    );
    it('data_hora sem fuso', () =>
      invalida(TOPICO, msg({ data_hora: '2026-06-01T10:00:00' }), /data_hora/));
    it('data_hora a mais de 5 minutos no futuro', () =>
      invalida(
        TOPICO,
        msg({ data_hora: new Date(Date.now() + 6 * 60_000).toISOString() }),
        /futuro/,
      ));
    it('tópico diferente do sensor_id', () =>
      invalida('sensores/SNS-SIM-002/leitura', msg(), /tópico/));
    it('tópico fora do formato', () =>
      invalida('outro/SNS-SIM-001', msg(), /tópico/));
    it('sensor desconhecido', () => {
      repo.copia = null;
      return invalida(TOPICO, msg(), /desconhecido/);
    });
    it('anterior à associação do sensor', () =>
      invalida(
        TOPICO,
        msg({ data_hora: '2025-12-31T23:59:59Z' }),
        /associação/,
      ));
  });

  it('tolera data_hora até 5 minutos no futuro', async () => {
    const r = await ingestao.processarLeitura(
      TOPICO,
      msg({ data_hora: new Date(Date.now() + 4 * 60_000).toISOString() }),
    );
    expect(r).toMatchObject({ tipo: 'guardada' });
  });

  it('propaga erros do repositório', async () => {
    repo.falha = true;
    await expect(ingestao.processarLeitura(TOPICO, msg())).rejects.toThrow(
      'db em baixo',
    );
    expect(pub.publicados).toEqual([]);
  });

  describe('alertas de enchimento', () => {
    const leituraA = (nivel: number, dataHora = '2026-06-01T10:00:00Z') =>
      ingestao.processarLeitura(
        TOPICO,
        msg({ nivel_enchimento: nivel, data_hora: dataHora }),
      );
    const alertasCriados = () =>
      pub.publicados.filter((p) => p.topico === 'eventos/alerta/criado');

    it('cria CONTENTOR_QUASE_CHEIO ao atingir o limiar de aviso e publica o alerta completo', async () => {
      await leituraA(80);
      expect(alertasCriados()).toEqual([
        {
          topico: 'eventos/alerta/criado',
          objeto: {
            id: 1,
            tipo: 'CONTENTOR_QUASE_CHEIO',
            estado: 'ATIVO',
            data: '2026-06-01T12:00:00.000Z',
            descricao: 'Dumpster_01 atingiu 80.0% (limiar de aviso 80%).',
            contentor_id: 'Dumpster_01',
            sensor_id: null,
            reconhecido_por_id: null,
            resolvido_por_id: null,
          },
        },
      ]);
    });

    it('um salto além dos dois limiares cria só o CONTENTOR_CHEIO', async () => {
      await leituraA(96.2);
      expect(alertasCriados().map((p) => p.objeto)).toEqual([
        expect.objectContaining({
          tipo: 'CONTENTOR_CHEIO',
          descricao: 'Dumpster_01 atingiu 96.2% (limiar crítico 95%).',
        }),
      ]);
    });

    const existente = (tipo: AlertaTipo, estado: AlertaEstado): Alerta => ({
      id: 99,
      tipo,
      estado,
      data: new Date('2026-05-01T00:00:00Z'),
      descricao: 'anterior',
      contentorId: 'Dumpster_01',
      sensorId: null,
      reconhecidoPorId: null,
      resolvidoPorId: null,
    });

    it.each(['ATIVO', 'RECONHECIDO'] as const)(
      'não duplica um alerta do mesmo tipo em estado %s',
      async (estado) => {
        repo.alertas.push(existente('CONTENTOR_QUASE_CHEIO', estado));
        await leituraA(85);
        expect(alertasCriados()).toEqual([]);
      },
    );

    it('um alerta aberto de outro tipo não impede o novo', async () => {
      repo.alertas.push(existente('CONTENTOR_QUASE_CHEIO', 'ATIVO'));
      await leituraA(95);
      expect(alertasCriados().map((p) => p.objeto)).toEqual([
        expect.objectContaining({ tipo: 'CONTENTOR_CHEIO' }),
      ]);
    });

    it('volta a alertar depois de um alerta resolvido à mão', async () => {
      repo.alertas.push(existente('CONTENTOR_CHEIO', 'RESOLVIDO'));
      await leituraA(97);
      expect(alertasCriados().map((p) => p.objeto)).toEqual([
        expect.objectContaining({ tipo: 'CONTENTOR_CHEIO' }),
      ]);
    });

    it('uma descida de nível sem recolha não fecha nem cria alertas', async () => {
      await leituraA(96, '2026-06-01T10:00:00Z');
      pub.publicados = [];
      await leituraA(40, '2026-06-01T10:05:00Z');
      expect(repo.alertas.map((a) => a.estado)).toEqual(['ATIVO']);
      expect(
        pub.publicados.filter((p) => p.topico.startsWith('eventos/alerta/')),
      ).toEqual([]);
    });

    it('não avalia uma leitura que não é a mais recente do contentor', async () => {
      await leituraA(50, '2026-06-01T10:00:00Z');
      await leituraA(90, '2026-06-01T09:00:00Z');
      expect(alertasCriados()).toEqual([]);
    });

    it('avalia a leitura mais recente mesmo sem mudança de nível', async () => {
      await leituraA(97, '2026-06-01T10:00:00Z');
      repo.alertas.forEach((a) => (a.estado = 'RESOLVIDO'));
      pub.publicados = [];
      await leituraA(97, '2026-06-01T10:05:00Z');
      expect(alertasCriados()).toHaveLength(1);
    });

    it.each(['2026-06-01T09:00:00Z', '2026-06-01T10:00:00Z'])(
      'não cria alerta para leitura de %s, até à última recolha (10:00)',
      async (dataHora) => {
        repo.ultimaRecolha = new Date('2026-06-01T10:00:00Z');
        await leituraA(97, dataHora);
        expect(alertasCriados()).toEqual([]);
      },
    );

    it('usa os limiares do próprio contentor', async () => {
      repo.limiarAviso = 70;
      repo.limiarCritico = 92.5;
      await leituraA(75, '2026-06-01T10:00:00Z');
      await leituraA(92.5, '2026-06-01T10:05:00Z');
      expect(alertasCriados().map((p) => p.objeto)).toEqual([
        expect.objectContaining({
          descricao: 'Dumpster_01 atingiu 75.0% (limiar de aviso 70%).',
        }),
        expect.objectContaining({
          descricao: 'Dumpster_01 atingiu 92.5% (limiar crítico 92.5%).',
        }),
      ]);
    });

    const atualizados = () =>
      pub.publicados.filter((p) => p.topico === 'eventos/alerta/atualizado');

    it.each(['ATIVO', 'RECONHECIDO'] as const)(
      'cruzar o limiar crítico com um QUASE_CHEIO %s resolve-o e abre o CHEIO',
      async (estado) => {
        repo.alertas.push(existente('CONTENTOR_QUASE_CHEIO', estado));
        await leituraA(96);
        expect(repo.alertas.map((a) => [a.tipo, a.estado])).toEqual([
          ['CONTENTOR_QUASE_CHEIO', 'RESOLVIDO'],
          ['CONTENTOR_CHEIO', 'ATIVO'],
        ]);
        expect(repo.alertas[0].resolvidoPorId).toBeNull();
        expect(alertasCriados()).toHaveLength(1);
        expect(atualizados().map((p) => p.objeto)).toEqual([
          expect.objectContaining({ id: 99, estado: 'RESOLVIDO' }),
        ]);
      },
    );

    it('com um CHEIO aberto, uma leitura entre aviso e crítico não abre nada', async () => {
      repo.alertas.push(existente('CONTENTOR_CHEIO', 'ATIVO'));
      await leituraA(85);
      expect(repo.alertas.map((a) => [a.tipo, a.estado])).toEqual([
        ['CONTENTOR_CHEIO', 'ATIVO'],
      ]);
      expect(alertasCriados()).toEqual([]);
      expect(atualizados()).toEqual([]);
    });

    it('abaixo do limiar de aviso não cria alerta', async () => {
      await leituraA(79.9);
      expect(alertasCriados()).toEqual([]);
    });

    it('cria alerta para leitura posterior à última recolha', async () => {
      repo.ultimaRecolha = new Date('2026-06-01T10:00:00Z');
      await leituraA(97, '2026-06-01T10:00:01Z');
      expect(alertasCriados()).toHaveLength(1);
    });
  });

  describe('sensor volta a comunicar', () => {
    const leituraA = (dataHora: string, nivel = 50) =>
      ingestao.processarLeitura(
        TOPICO,
        msg({ nivel_enchimento: nivel, data_hora: dataHora }),
      );
    const atualizados = () =>
      pub.publicados.filter((p) => p.topico === 'eventos/alerta/atualizado');
    const semComunicacao = (
      estado: AlertaEstado = 'ATIVO',
      contentorId = 'Dumpster_01',
    ): Alerta => ({
      id: repo.alertas.length + 1,
      tipo: 'SENSOR_SEM_COMUNICACAO',
      estado,
      data: new Date('2026-06-01T09:30:00Z'),
      descricao: 'Sensor SNS-SIM-001 (Dumpster_01) sem leituras',
      contentorId,
      sensorId: 'SNS-SIM-001',
      reconhecidoPorId: estado === 'RECONHECIDO' ? 7 : null,
      resolvidoPorId: null,
    });

    beforeEach(() => {
      repo.copia!.ultimaComunicacao = new Date('2026-06-01T09:00:00Z');
    });

    it('a leitura mais recente fecha o SENSOR_SEM_COMUNICACAO aberto e publica-o', async () => {
      repo.alertas = [semComunicacao()];
      await leituraA('2026-06-01T10:00:00Z');
      expect(repo.alertas[0].estado).toBe('RESOLVIDO');
      expect(atualizados()).toEqual([
        {
          topico: 'eventos/alerta/atualizado',
          objeto: {
            id: 1,
            tipo: 'SENSOR_SEM_COMUNICACAO',
            estado: 'RESOLVIDO',
            data: '2026-06-01T09:30:00.000Z',
            descricao: 'Sensor SNS-SIM-001 (Dumpster_01) sem leituras',
            contentor_id: 'Dumpster_01',
            sensor_id: 'SNS-SIM-001',
            reconhecido_por_id: null,
            resolvido_por_id: null,
          },
        },
      ]);
    });

    it('também fecha um alerta já reconhecido', async () => {
      repo.alertas = [semComunicacao('RECONHECIDO')];
      await leituraA('2026-06-01T10:00:00Z');
      expect(repo.alertas[0].estado).toBe('RESOLVIDO');
      expect(atualizados()).toHaveLength(1);
    });

    it('uma leitura atrasada não fecha nada', async () => {
      repo.alertas = [semComunicacao()];
      await leituraA('2026-06-01T08:00:00Z');
      expect(repo.alertas[0].estado).toBe('ATIVO');
      expect(atualizados()).toEqual([]);
    });

    it('fecha mesmo com leitura anterior à última recolha, sem abrir alertas de enchimento', async () => {
      repo.ultimaRecolha = new Date('2026-06-01T11:00:00Z');
      repo.alertas = [semComunicacao()];
      await leituraA('2026-06-01T10:00:00Z', 97);
      expect(repo.alertas.map((a) => [a.tipo, a.estado])).toEqual([
        ['SENSOR_SEM_COMUNICACAO', 'RESOLVIDO'],
      ]);
    });

    it('o SENSOR_SEM_COMUNICACAO fecha-se à parte e o QUASE_CHEIO escala para CHEIO', async () => {
      repo.alertas = [
        { ...semComunicacao(), tipo: 'CONTENTOR_QUASE_CHEIO', sensorId: null },
      ];
      repo.alertas.push(semComunicacao());
      await leituraA('2026-06-01T10:00:00Z', 96);
      expect(repo.alertas.map((a) => [a.tipo, a.estado])).toEqual([
        ['CONTENTOR_QUASE_CHEIO', 'RESOLVIDO'],
        ['SENSOR_SEM_COMUNICACAO', 'RESOLVIDO'],
        ['CONTENTOR_CHEIO', 'ATIVO'],
      ]);
      expect(pub.publicados.map((p) => p.topico)).toEqual([
        'eventos/alerta/atualizado',
        'eventos/alerta/atualizado',
        'eventos/alerta/criado',
        'eventos/nivel/atualizado',
      ]);
    });

    it('não toca no alerta de outro contentor', async () => {
      repo.alertas = [semComunicacao('ATIVO', 'Dumpster_02')];
      await leituraA('2026-06-01T10:00:00Z');
      expect(repo.alertas[0].estado).toBe('ATIVO');
      expect(atualizados()).toEqual([]);
    });
  });
});
