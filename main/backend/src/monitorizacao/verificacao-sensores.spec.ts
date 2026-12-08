import { Logger } from '@nestjs/common';
import { Alerta, AlertaEstado, ESTADOS_ABERTOS } from './alertas';
import { Publicador } from './publicador';
import {
  DecidirSemComunicacao,
  ResultadoVerificar,
  SensoresRepository,
  VerificacaoSensores,
} from './verificacao-sensores';

interface CopiaMemoria {
  contentorId: string;
  sensorId: string | null;
  sensorAssociadoEm: Date | null;
  ultimaComunicacao: Date | null;
}

class RepositorioMemoria extends SensoresRepository {
  copias: CopiaMemoria[] = [];
  alertas: Alerta[] = [];
  bloqueado = false;

  verificar(
    agora: Date,
    decidir: DecidirSemComunicacao,
  ): Promise<ResultadoVerificar> {
    if (this.bloqueado) return Promise.resolve({ bloqueado: true });
    const novos = decidir(
      this.copias.map((c) => ({
        ...c,
        alertaAberto: this.alertas.some(
          (a) =>
            a.contentorId === c.contentorId &&
            a.tipo === 'SENSOR_SEM_COMUNICACAO' &&
            ESTADOS_ABERTOS.includes(a.estado),
        ),
      })),
    );
    const alertasCriados = novos.map((n) => {
      const alerta: Alerta = {
        id: this.alertas.length + 1,
        tipo: 'SENSOR_SEM_COMUNICACAO',
        estado: 'ATIVO',
        data: agora,
        descricao: n.descricao,
        contentorId: n.contentorId,
        sensorId: n.sensorId,
        reconhecidoPorId: null,
        resolvidoPorId: null,
      };
      this.alertas.push(alerta);
      return alerta;
    });
    return Promise.resolve({ bloqueado: false, alertasCriados });
  }
}

class PublicadorGravador extends Publicador {
  publicados: { topico: string; objeto: unknown }[] = [];
  publicar(topico: string, objeto: unknown) {
    this.publicados.push({ topico, objeto });
    return Promise.resolve();
  }
}

const JANELA_MIN = 15;
// Winter: the Azores are UTC−1.
const AGORA = new Date('2026-12-07T22:30:00Z');
const minutosAntes = (min: number, de = AGORA) =>
  new Date(de.getTime() - min * 60_000);

const copia = (extra: Partial<CopiaMemoria> = {}): CopiaMemoria => ({
  contentorId: 'Dumpster_01',
  sensorId: 'SNS-SIM-001',
  sensorAssociadoEm: new Date('2026-12-05T09:00:00Z'),
  ultimaComunicacao: minutosAntes(20),
  ...extra,
});

describe('VerificacaoSensores.verificarSensores', () => {
  let repo: RepositorioMemoria;
  let pub: PublicadorGravador;
  let verificacao: VerificacaoSensores;

  beforeAll(() => {
    Logger.overrideLogger(false);
  });
  beforeEach(() => {
    repo = new RepositorioMemoria();
    pub = new PublicadorGravador();
    verificacao = new VerificacaoSensores(repo, pub, JANELA_MIN);
  });

  const descricoes = () => repo.alertas.map((a) => a.descricao);

  it('abre SENSOR_SEM_COMUNICACAO para um sensor calado além da janela e publica o alerta completo', async () => {
    repo.copias = [copia({ ultimaComunicacao: minutosAntes(20) })];
    await verificacao.verificarSensores(AGORA);
    expect(pub.publicados).toEqual([
      {
        topico: 'eventos/alerta/criado',
        objeto: {
          id: 1,
          tipo: 'SENSOR_SEM_COMUNICACAO',
          estado: 'ATIVO',
          data: '2026-12-07T22:30:00.000Z',
          descricao:
            'Sensor SNS-SIM-001 (Dumpster_01) sem leituras desde 07-12-2026 21:10 (Açores) (janela de 15 min).',
          contentor_id: 'Dumpster_01',
          sensor_id: 'SNS-SIM-001',
          reconhecido_por_id: null,
          resolvido_por_id: null,
        },
      },
    ]);
  });

  it('não alerta dentro da janela nem exatamente no seu limite', async () => {
    repo.copias = [
      copia({ contentorId: 'A', ultimaComunicacao: minutosAntes(5) }),
      copia({ contentorId: 'B', ultimaComunicacao: minutosAntes(15) }),
    ];
    await verificacao.verificarSensores(AGORA);
    expect(repo.alertas).toEqual([]);
    expect(pub.publicados).toEqual([]);
  });

  it('alerta logo que a janela é ultrapassada', async () => {
    repo.copias = [
      copia({ ultimaComunicacao: new Date(minutosAntes(15).getTime() - 1) }),
    ];
    await verificacao.verificarSensores(AGORA);
    expect(repo.alertas).toHaveLength(1);
  });

  describe('sensor que nunca enviou leituras', () => {
    it('conta a janela a partir da associação e di-lo na descrição', async () => {
      repo.copias = [copia({ ultimaComunicacao: null })];
      await verificacao.verificarSensores(AGORA);
      expect(descricoes()).toEqual([
        'Sensor SNS-SIM-001 (Dumpster_01) sem leituras desde que foi associado em 05-12-2026 08:00 (Açores) (janela de 15 min).',
      ]);
    });

    it('associado há menos que a janela não alerta', async () => {
      repo.copias = [
        copia({ ultimaComunicacao: null, sensorAssociadoEm: minutosAntes(3) }),
      ];
      await verificacao.verificarSensores(AGORA);
      expect(repo.alertas).toEqual([]);
    });
  });

  describe('sensor trocado depois da última leitura do contentor', () => {
    it('conta a janela a partir da nova associação, não da leitura do sensor anterior', async () => {
      repo.copias = [
        copia({
          ultimaComunicacao: minutosAntes(300),
          sensorAssociadoEm: minutosAntes(5),
        }),
      ];
      await verificacao.verificarSensores(AGORA);
      expect(repo.alertas).toEqual([]);
    });

    it('calado além da janela, di-lo desde a associação', async () => {
      repo.copias = [
        copia({
          ultimaComunicacao: minutosAntes(300),
          sensorAssociadoEm: minutosAntes(20),
        }),
      ];
      await verificacao.verificarSensores(AGORA);
      expect(descricoes()).toEqual([
        'Sensor SNS-SIM-001 (Dumpster_01) sem leituras desde que foi associado em 07-12-2026 21:10 (Açores) (janela de 15 min).',
      ]);
    });
  });

  describe('um só alerta aberto por contentor', () => {
    const existente = (estado: AlertaEstado): Alerta => ({
      id: 1,
      tipo: 'SENSOR_SEM_COMUNICACAO',
      estado,
      data: minutosAntes(5),
      descricao: 'anterior',
      contentorId: 'Dumpster_01',
      sensorId: 'SNS-SIM-001',
      reconhecidoPorId: estado === 'RECONHECIDO' ? 7 : null,
      resolvidoPorId: null,
    });

    it.each<AlertaEstado>(['ATIVO', 'RECONHECIDO'])(
      'não abre outro enquanto há um %s',
      async (estado) => {
        repo.alertas = [existente(estado)];
        repo.copias = [copia()];
        await verificacao.verificarSensores(AGORA);
        expect(repo.alertas).toHaveLength(1);
        expect(pub.publicados).toEqual([]);
      },
    );

    it('volta a abrir depois de um RESOLVIDO', async () => {
      repo.alertas = [existente('RESOLVIDO')];
      repo.copias = [copia()];
      await verificacao.verificarSensores(AGORA);
      expect(repo.alertas).toHaveLength(2);
    });

    it('verificações seguidas não duplicam o alerta', async () => {
      repo.copias = [copia()];
      await verificacao.verificarSensores(AGORA);
      await verificacao.verificarSensores(new Date(AGORA.getTime() + 60_000));
      expect(repo.alertas).toHaveLength(1);
    });
  });

  it('no verão a hora dos Açores é UTC+0', async () => {
    const agoraVerao = new Date('2026-07-15T14:30:00Z');
    repo.copias = [
      copia({
        sensorAssociadoEm: new Date('2026-07-01T09:00:00Z'),
        ultimaComunicacao: minutosAntes(20, agoraVerao),
      }),
    ];
    await verificacao.verificarSensores(agoraVerao);
    expect(descricoes()).toEqual([
      'Sensor SNS-SIM-001 (Dumpster_01) sem leituras desde 15-07-2026 14:10 (Açores) (janela de 15 min).',
    ]);
  });

  it('usa a janela configurada na descrição e na regra', async () => {
    verificacao = new VerificacaoSensores(repo, pub, 2);
    repo.copias = [copia({ ultimaComunicacao: minutosAntes(3) })];
    await verificacao.verificarSensores(AGORA);
    expect(descricoes()).toEqual([
      'Sensor SNS-SIM-001 (Dumpster_01) sem leituras desde 07-12-2026 21:27 (Açores) (janela de 2 min).',
    ]);
  });

  it('abre um alerta por cada contentor calado', async () => {
    repo.copias = [
      copia({ contentorId: 'A', sensorId: 'S-A' }),
      copia({
        contentorId: 'B',
        sensorId: 'S-B',
        ultimaComunicacao: minutosAntes(1),
      }),
      copia({ contentorId: 'C', sensorId: 'S-C' }),
    ];
    await verificacao.verificarSensores(AGORA);
    expect(repo.alertas.map((a) => [a.contentorId, a.sensorId])).toEqual([
      ['A', 'S-A'],
      ['C', 'S-C'],
    ]);
    expect(pub.publicados).toHaveLength(2);
  });

  it('sem o lock (outra réplica a verificar) não cria nem publica nada', async () => {
    repo.bloqueado = true;
    repo.copias = [copia()];
    await verificacao.verificarSensores(AGORA);
    expect(repo.alertas).toEqual([]);
    expect(pub.publicados).toEqual([]);
  });

  it('ignora contentores sem sensor ou sem nenhuma data de referência', async () => {
    repo.copias = [
      copia({ contentorId: 'A', sensorId: null }),
      copia({
        contentorId: 'B',
        ultimaComunicacao: null,
        sensorAssociadoEm: null,
      }),
    ];
    await verificacao.verificarSensores(AGORA);
    expect(repo.alertas).toEqual([]);
    expect(pub.publicados).toEqual([]);
  });
});
