import { Logger } from '@nestjs/common';
import {
  CopiaSensor,
  IngestaoLeituras,
  LeiturasRepository,
  Publicador,
  ResultadoGuardar,
} from './ingestao-leituras';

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
  falha = false;

  encontrarCopiaPorSensor(sensorId: string) {
    if (this.falha) return Promise.reject(new Error('db em baixo'));
    return Promise.resolve(
      this.copia?.sensorId === sensorId ? this.copia : null,
    );
  }

  guardarLeitura(l: {
    sensorId: string;
    contentorId: string;
    nivelMedido: number;
    nivelEnchimento: number;
    dataHora: Date;
  }): Promise<ResultadoGuardar> {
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
    return Promise.resolve({ duplicada: false, nivelMudou });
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
});
