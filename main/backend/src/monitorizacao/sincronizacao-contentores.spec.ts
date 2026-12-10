import { Logger } from '@nestjs/common';
import { Alerta, ESTADOS_ABERTOS } from './alertas';
import { Publicador } from './publicador';
import {
  ContentoresRepository,
  CopiaContentorSync,
  SincronizacaoContentores,
  TxContentores,
} from './sincronizacao-contentores';

class RepositorioMemoria
  extends ContentoresRepository
  implements TxContentores
{
  linhas = new Map<string, CopiaContentorSync>();
  alertas: Alerta[] = [];
  falha = false;
  emTransacao = false;
  // Whether each resolve ran inside the transaction.
  resolucoes: boolean[] = [];

  async executar<T>(fn: (tx: TxContentores) => Promise<T>): Promise<T> {
    if (this.falha) throw new Error('db em baixo');
    this.emTransacao = true;
    try {
      return await fn(this);
    } finally {
      this.emTransacao = false;
    }
  }
  obter(id: string) {
    return Promise.resolve(this.linhas.get(id) ?? null);
  }
  criar(copia: CopiaContentorSync) {
    this.linhas.set(copia.contentorId, { ...copia });
    return Promise.resolve();
  }
  atualizar(id: string, dados: Partial<CopiaContentorSync>) {
    Object.assign(this.linhas.get(id)!, dados);
    return Promise.resolve();
  }
  libertarSensor(sensorId: string, excetoContentorId: string) {
    for (const l of this.linhas.values()) {
      if (l.sensorId === sensorId && l.contentorId !== excetoContentorId) {
        l.sensorId = null;
        l.sensorAssociadoEm = null;
      }
    }
    return Promise.resolve();
  }
  resolverAlertasAbertos(contentorId: string) {
    this.resolucoes.push(this.emTransacao);
    const abertos = this.alertas.filter(
      (a) =>
        a.contentorId === contentorId && ESTADOS_ABERTOS.includes(a.estado),
    );
    for (const a of abertos) {
      a.estado = 'RESOLVIDO';
      a.resolvidoPorId = null;
    }
    return Promise.resolve(abertos.map((a) => ({ ...a })));
  }
}

// Records each publish and whether the transaction was still open at that moment.
class PublicadorGravador extends Publicador {
  publicados: { topico: string; objeto: unknown; emTransacao: boolean }[] = [];
  constructor(private readonly repo: RepositorioMemoria) {
    super();
  }
  publicar(topico: string, objeto: unknown) {
    this.publicados.push({
      topico,
      objeto,
      emTransacao: this.repo.emTransacao,
    });
    return Promise.resolve();
  }
}

const alertaAberto = (id: number, extra: Partial<Alerta> = {}): Alerta => ({
  id,
  tipo: 'CONTENTOR_CHEIO',
  estado: 'ATIVO',
  data: new Date('2026-06-01T10:00:00Z'),
  descricao: 'Contentor CNT-1 atingiu 96.0%.',
  contentorId: 'CNT-1',
  sensorId: null,
  reconhecidoPorId: null,
  resolvidoPorId: null,
  ...extra,
});

const TOPICO = 'eventos/contentor/atualizado';
const contentor = (extra: Record<string, unknown> = {}) => ({
  id: 'CNT-1',
  zona: 'Centro',
  localizacao: [37.8, -25.7],
  capacidade_l: 800,
  limiar_aviso: 80,
  limiar_critico: 95,
  ultima_recolha: '2026-06-01T10:00:00Z',
  sensor_id: null,
  ...extra,
});
const evento = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    op: 'CRIADO',
    contentor_id: 'CNT-1',
    contentor: contentor(),
    sensor_id: null,
    ...extra,
  });

describe('SincronizacaoContentores', () => {
  let repo: RepositorioMemoria;
  let publicador: PublicadorGravador;
  let sync: SincronizacaoContentores;
  let aviso: jest.SpyInstance;

  beforeEach(() => {
    repo = new RepositorioMemoria();
    publicador = new PublicadorGravador(repo);
    sync = new SincronizacaoContentores(repo, publicador);
    aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  const processar = (m: string) => sync.processarContentor(TOPICO, m);
  const invalido = (motivo: string) =>
    expect(aviso).toHaveBeenCalledWith(
      JSON.stringify({
        evento: 'evento_contentor_invalido',
        motivo,
        topico: TOPICO,
      }),
    );

  it('CRIADO cria a cópia com localização, limiares e ultima_recolha', async () => {
    await processar(evento());

    expect(repo.linhas.get('CNT-1')).toEqual({
      contentorId: 'CNT-1',
      zona: 'Centro',
      latitude: 37.8,
      longitude: -25.7,
      limiarAviso: 80,
      limiarCritico: 95,
      ultimaRecolha: new Date('2026-06-01T10:00:00Z'),
      sensorId: null,
      sensorAssociadoEm: null,
      correcaoPp: 0,
      removidoEm: null,
    });
  });

  it('ALTERADO atualiza campos mas não toca na ultima_recolha da cópia', async () => {
    await processar(evento());
    await processar(
      evento({
        op: 'ALTERADO',
        contentor: contentor({
          limiar_aviso: 70,
          zona: 'Norte',
          ultima_recolha: '2020-01-01T00:00:00Z',
        }),
      }),
    );

    const l = repo.linhas.get('CNT-1')!;
    expect(l.limiarAviso).toBe(70);
    expect(l.zona).toBe('Norte');
    expect(l.ultimaRecolha).toEqual(new Date('2026-06-01T10:00:00Z'));
  });

  it('ALTERADO de contentor desconhecido cria a cópia', async () => {
    await processar(evento({ op: 'ALTERADO' }));
    expect(repo.linhas.has('CNT-1')).toBe(true);
  });

  it('sem op mas com contentor trata como ALTERADO e limpa removido_em', async () => {
    await processar(evento());
    repo.linhas.get('CNT-1')!.removidoEm = new Date();
    await processar(evento({ op: undefined }));
    expect(repo.linhas.get('CNT-1')!.removidoEm).toBeNull();
  });

  it('guarda o sensor e o sensor_associado_em do evento', async () => {
    await processar(
      evento({
        sensor_id: 'S1',
        sensor_associado_em: '2026-06-02T08:00:00Z',
      }),
    );
    const l = repo.linhas.get('CNT-1')!;
    expect(l.sensorId).toBe('S1');
    expect(l.sensorAssociadoEm).toEqual(new Date('2026-06-02T08:00:00Z'));
  });

  it('sensor_associado_em null explícito limpa a data mesmo com o mesmo sensor', async () => {
    await processar(
      evento({ sensor_id: 'S1', sensor_associado_em: '2026-06-02T08:00:00Z' }),
    );
    await processar(
      evento({ op: 'ALTERADO', sensor_id: 'S1', sensor_associado_em: null }),
    );
    expect(repo.linhas.get('CNT-1')!.sensorAssociadoEm).toBeNull();
  });

  it('mover sensor: o evento do destino limpa o contentor de origem', async () => {
    await processar(evento({ sensor_id: 'S1' }));
    await processar(
      evento({
        contentor_id: 'CNT-2',
        contentor: contentor({ id: 'CNT-2' }),
        sensor_id: 'S1',
      }),
    );
    expect(repo.linhas.get('CNT-1')!.sensorId).toBeNull();
    expect(repo.linhas.get('CNT-1')!.sensorAssociadoEm).toBeNull();
    expect(repo.linhas.get('CNT-2')!.sensorId).toBe('S1');
  });

  it('mover sensor: o evento da origem (sensor null) depois do destino não apaga o destino', async () => {
    await processar(evento({ sensor_id: 'S1' }));
    await processar(
      evento({
        contentor_id: 'CNT-2',
        contentor: contentor({ id: 'CNT-2' }),
        sensor_id: 'S1',
      }),
    );
    await processar(evento({ op: 'ALTERADO', sensor_id: null }));
    expect(repo.linhas.get('CNT-2')!.sensorId).toBe('S1');
    expect(repo.linhas.get('CNT-1')!.sensorId).toBeNull();
  });

  it('desassociar (sensor_id null) limpa sensor e associado_em', async () => {
    await processar(
      evento({ sensor_id: 'S1', sensor_associado_em: '2026-06-02T08:00:00Z' }),
    );
    await processar(
      evento({ op: 'ALTERADO', sensor_id: null, sensor_associado_em: null }),
    );
    const l = repo.linhas.get('CNT-1')!;
    expect(l.sensorId).toBeNull();
    expect(l.sensorAssociadoEm).toBeNull();
  });

  describe('correcao_pp', () => {
    it('é definida quando o evento a traz', async () => {
      await processar(evento({ sensor_id: 'S1', correcao_pp: -2.5 }));
      expect(repo.linhas.get('CNT-1')!.correcaoPp).toBe(-2.5);
    });

    it('volta a 0 quando o sensor muda e o evento não a traz', async () => {
      await processar(evento({ sensor_id: 'S1', correcao_pp: -2.5 }));
      await processar(evento({ op: 'ALTERADO', sensor_id: 'S2' }));
      expect(repo.linhas.get('CNT-1')!.correcaoPp).toBe(0);
    });

    it('mantém-se quando o sensor é o mesmo e o evento não a traz', async () => {
      await processar(evento({ sensor_id: 'S1', correcao_pp: -2.5 }));
      await processar(evento({ op: 'ALTERADO', sensor_id: 'S1' }));
      expect(repo.linhas.get('CNT-1')!.correcaoPp).toBe(-2.5);
    });
  });

  it('nunca toca em nivel_atual nem ultima_comunicacao', async () => {
    await processar(evento());
    Object.assign(repo.linhas.get('CNT-1')!, {
      nivelAtual: 42,
      ultimaComunicacao: new Date('2026-06-03T00:00:00Z'),
    });
    await processar(evento({ op: 'ALTERADO', sensor_id: 'S1' }));
    const l = repo.linhas.get('CNT-1') as unknown as Record<string, unknown>;
    expect(l.nivelAtual).toBe(42);
    expect(l.ultimaComunicacao).toEqual(new Date('2026-06-03T00:00:00Z'));
  });

  describe('REMOVIDO', () => {
    it('marca removido_em e limpa o sensor, mantendo a linha', async () => {
      await processar(
        evento({
          sensor_id: 'S1',
          sensor_associado_em: '2026-06-02T08:00:00Z',
        }),
      );
      await processar(
        JSON.stringify({ op: 'REMOVIDO', contentor_id: 'CNT-1' }),
      );
      const l = repo.linhas.get('CNT-1')!;
      expect(l.removidoEm).toBeInstanceOf(Date);
      expect(l.sensorId).toBeNull();
      expect(l.sensorAssociadoEm).toBeNull();
    });

    it('REMOVIDO repetido mantém o removido_em original', async () => {
      await processar(evento());
      const msg = JSON.stringify({ op: 'REMOVIDO', contentor_id: 'CNT-1' });
      await processar(msg);
      const primeiro = repo.linhas.get('CNT-1')!.removidoEm;
      jest.useFakeTimers().setSystemTime(Date.now() + 60_000);
      await processar(msg);
      jest.useRealTimers();
      expect(repo.linhas.get('CNT-1')!.removidoEm).toBe(primeiro);
    });

    it('contentor desconhecido: nada a fazer', async () => {
      await processar(JSON.stringify({ op: 'REMOVIDO', contentor_id: 'X' }));
      expect(repo.linhas.size).toBe(0);
      expect(publicador.publicados).toEqual([]);
    });

    it('resolve os alertas abertos e publica cada um em alerta.atualizado depois da transação', async () => {
      await processar(evento());
      repo.alertas = [
        alertaAberto(1),
        alertaAberto(2, { estado: 'RECONHECIDO', reconhecidoPorId: 3 }),
        alertaAberto(3, { contentorId: 'CNT-2' }),
      ];

      await processar(
        JSON.stringify({ op: 'REMOVIDO', contentor_id: 'CNT-1' }),
      );

      expect(repo.resolucoes).toEqual([true]);
      expect(
        publicador.publicados.map(({ topico, emTransacao }) => ({
          topico,
          emTransacao,
        })),
      ).toEqual([
        { topico: 'eventos/alerta/atualizado', emTransacao: false },
        { topico: 'eventos/alerta/atualizado', emTransacao: false },
      ]);
      expect(publicador.publicados.map((p) => p.objeto)).toMatchObject([
        { id: 1, estado: 'RESOLVIDO', resolvido_por_id: null },
        { id: 2, estado: 'RESOLVIDO', reconhecido_por_id: 3 },
      ]);
    });

    it('REMOVIDO repetido sem alertas abertos não publica nada', async () => {
      await processar(evento());
      repo.alertas = [alertaAberto(1)];
      const msg = JSON.stringify({ op: 'REMOVIDO', contentor_id: 'CNT-1' });
      await processar(msg);
      publicador.publicados = [];

      await processar(msg);

      expect(publicador.publicados).toEqual([]);
    });
  });

  describe('calibração (sem op nem contentor)', () => {
    const calib = (extra: Record<string, unknown>) =>
      JSON.stringify({ contentor_id: 'CNT-1', ...extra });

    it('atualiza só sensor_id e correcao_pp de uma linha existente', async () => {
      await processar(evento({ sensor_id: 'S1' }));
      await processar(calib({ sensor_id: 'S1', correcao_pp: 1.5 }));
      const l = repo.linhas.get('CNT-1')!;
      expect(l.correcaoPp).toBe(1.5);
      expect(l.zona).toBe('Centro');
    });

    it('ao mudar de sensor usa o associado_em do evento, nunca o do sensor anterior', async () => {
      await processar(
        evento({
          sensor_id: 'S1',
          sensor_associado_em: '2026-06-02T08:00:00Z',
        }),
      );
      await processar(calib({ sensor_id: 'S2' }));
      expect(repo.linhas.get('CNT-1')!.sensorAssociadoEm).toBeNull();
      await processar(
        calib({ sensor_id: 'S3', sensor_associado_em: '2026-07-01T00:00:00Z' }),
      );
      expect(repo.linhas.get('CNT-1')!.sensorAssociadoEm).toEqual(
        new Date('2026-07-01T00:00:00Z'),
      );
    });

    it('ao mudar de sensor liberta-o das outras linhas', async () => {
      await processar(evento({ sensor_id: 'S1' }));
      await processar(
        evento({
          contentor_id: 'CNT-2',
          contentor: contentor({ id: 'CNT-2' }),
        }),
      );
      await processar(calib({ contentor_id: 'CNT-2', sensor_id: 'S1' }));
      expect(repo.linhas.get('CNT-1')!.sensorId).toBeNull();
      expect(repo.linhas.get('CNT-2')!.sensorId).toBe('S1');
    });

    it('linha desconhecida: regista e confirma sem criar', async () => {
      await processar(calib({ sensor_id: 'S1', correcao_pp: 1.5 }));
      expect(repo.linhas.size).toBe(0);
      expect(aviso).toHaveBeenCalled();
    });
  });

  describe('validação', () => {
    it.each([
      ['{', 'Payload não é JSON válido'],
      ['[]', 'Payload não é um objeto JSON'],
      [JSON.stringify({ op: 'CRIADO' }), 'contentor_id em falta ou inválido'],
      [JSON.stringify({ op: 'APAGADO', contentor_id: 'CNT-1' }), 'op inválida'],
      [
        evento({ contentor: contentor({ zona: 1 }) }),
        'contentor.zona em falta ou inválida',
      ],
      [
        evento({ contentor: contentor({ localizacao: [1] }) }),
        'contentor.localizacao tem de ser [latitude, longitude] numéricos',
      ],
      [
        evento({ contentor: contentor({ limiar_aviso: 'x' }) }),
        'contentor.limiar_aviso e limiar_critico têm de ser números',
      ],
      [evento({ contentor: undefined }), 'contentor em falta para a op CRIADO'],
    ])('rejeita %s e confirma', async (payload, motivo) => {
      await expect(processar(payload)).resolves.toBeDefined();
      invalido(motivo);
      expect(repo.linhas.size).toBe(0);
    });
  });

  it('propaga erros do repositório para o payload não ser confirmado', async () => {
    repo.falha = true;
    await expect(processar(evento())).rejects.toThrow('db em baixo');
  });
});
