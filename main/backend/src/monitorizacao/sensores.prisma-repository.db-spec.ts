import {
  copiaContentor,
  criarPrismaTeste,
  segurarEmTransacao,
  truncar,
} from '../prisma/db-test';
import { avaliarAlertas } from './alertas';
import { NovaLeitura } from './ingestao-leituras';
import { LeiturasPrismaRepository } from './leituras.prisma-repository';
import { SensoresPrismaRepository } from './sensores.prisma-repository';
import { decidirSemComunicacao } from './verificacao-sensores';

const prisma = criarPrismaTeste();
const repositorio = new SensoresPrismaRepository(prisma);
const leituras = new LeiturasPrismaRepository(prisma);

const JANELA_MIN = 15;
const AGORA = new Date('2026-12-07T22:30:00Z');
const minutosAntes = (min: number, de = AGORA) =>
  new Date(de.getTime() - min * 60_000);

// The same `decidir` VerificacaoSensores passes in.
function verificar(agora: Date) {
  return repositorio.verificar(agora, (sensores) =>
    decidirSemComunicacao(agora, JANELA_MIN, sensores),
  );
}

beforeEach(() => truncar(prisma));

afterAll(() => prisma.$disconnect());

describe('SensoresPrismaRepository (Postgres)', () => {
  it('skips the check when another replica holds the advisory lock', async () => {
    await prisma.copiaContentor.create({
      data: {
        ...copiaContentor('CTN-1', 'SNS-1'),
        sensorAssociadoEm: minutosAntes(60),
        ultimaComunicacao: minutosAntes(20),
      },
    });
    const libertar = await segurarEmTransacao(
      'SELECT pg_advisory_xact_lock(58, 1)',
    );

    const bloqueado = await verificar(AGORA);
    await libertar();

    expect(bloqueado).toEqual({ bloqueado: true });
    expect(await prisma.alerta.count()).toBe(0);

    const livre = await verificar(AGORA);
    expect(livre.bloqueado).toBe(false);
    if (!livre.bloqueado) {
      expect(livre.alertasCriados).toHaveLength(1);
      expect(livre.alertasCriados[0]).toMatchObject({
        contentorId: 'CTN-1',
        sensorId: 'SNS-1',
        tipo: 'SENSOR_SEM_COMUNICACAO',
        estado: 'ATIVO',
        data: AGORA,
      });
    }
  });

  it('creates at most one silence alert when concurrent checks run at once', async () => {
    await prisma.copiaContentor.create({
      data: {
        ...copiaContentor('CTN-1', 'SNS-1'),
        sensorAssociadoEm: minutosAntes(60),
        ultimaComunicacao: minutosAntes(20),
      },
    });

    const resultados = await Promise.all(
      [1, 2, 3, 4, 5].map(() => verificar(AGORA)),
    );

    expect(resultados.some((r) => !r.bloqueado)).toBe(true);
    expect(
      resultados.flatMap((r) => (r.bloqueado ? [] : r.alertasCriados)),
    ).toHaveLength(1);
    expect(await prisma.alerta.count()).toBe(1);
  });

  it('skips a container row locked by an in-flight reading and leaves no wrong alert after commit', async () => {
    await prisma.copiaContentor.createMany({
      data: [
        {
          ...copiaContentor('CTN-1', 'SNS-1'),
          sensorAssociadoEm: minutosAntes(60),
          ultimaComunicacao: minutosAntes(20),
        },
        {
          ...copiaContentor('CTN-2', 'SNS-2'),
          sensorAssociadoEm: minutosAntes(60),
          ultimaComunicacao: minutosAntes(20),
        },
      ],
    });
    // Another reading is updating CTN-1 right now with a fresh timestamp, not yet committed.
    const libertar = await segurarEmTransacao(`
      UPDATE monitorizacao.copia_contentores
      SET ultima_comunicacao = '2026-12-07T22:29:00Z'
      WHERE contentor_id = 'CTN-1'`);

    const durante = await verificar(AGORA);
    await libertar();

    expect(durante.bloqueado).toBe(false);
    if (!durante.bloqueado) {
      expect(durante.alertasCriados.map((a) => a.contentorId)).toEqual([
        'CTN-2',
      ]);
    }

    // After COMMIT, CTN-1 has the fresh timestamp and still raises no alert.
    expect(await verificar(AGORA)).toEqual({
      bloqueado: false,
      alertasCriados: [],
    });
    const alertas = await prisma.alerta.findMany({ orderBy: { id: 'asc' } });
    expect(alertas.map((a) => [a.contentorId, a.tipo])).toEqual([
      ['CTN-2', 'SENSOR_SEM_COMUNICACAO'],
    ]);
  });

  it('lets a subsequent reading close the SENSOR_SEM_COMUNICACAO alert', async () => {
    await prisma.copiaContentor.create({
      data: {
        ...copiaContentor('CTN-1', 'SNS-1'),
        sensorAssociadoEm: minutosAntes(60),
        ultimaComunicacao: minutosAntes(20),
      },
    });

    const detecao = await verificar(AGORA);
    expect(detecao.bloqueado).toBe(false);

    const leitura: NovaLeitura = {
      sensorId: 'SNS-1',
      contentorId: 'CTN-1',
      nivelMedido: 25,
      nivelEnchimento: 25,
      dataHora: new Date('2026-12-07T22:31:00Z'),
    };
    const guardada = await leituras.guardarLeitura(leitura, (estado) =>
      avaliarAlertas(leitura, estado),
    );
    expect(guardada).toMatchObject({
      duplicada: false,
      alertasFechados: [
        {
          contentorId: 'CTN-1',
          tipo: 'SENSOR_SEM_COMUNICACAO',
          estado: 'RESOLVIDO',
          resolvidoPorId: null,
        },
      ],
    });
  });

  it('selects only containers with a sensor past the threshold', async () => {
    await prisma.copiaContentor.createMany({
      data: [
        {
          ...copiaContentor('CTN-CALADO', 'SNS-1'),
          sensorAssociadoEm: minutosAntes(60),
          ultimaComunicacao: minutosAntes(20),
        },
        {
          ...copiaContentor('CTN-NUNCA-LEU', 'SNS-2'),
          sensorAssociadoEm: minutosAntes(20),
          ultimaComunicacao: null,
        },
        {
          ...copiaContentor('CTN-TROCADO-CALADO', 'SNS-3'),
          sensorAssociadoEm: minutosAntes(20),
          ultimaComunicacao: minutosAntes(300),
        },
        {
          ...copiaContentor('CTN-TROCADO-RECENTE', 'SNS-4'),
          sensorAssociadoEm: minutosAntes(5),
          ultimaComunicacao: minutosAntes(300),
        },
        {
          ...copiaContentor('CTN-NO-LIMITE', 'SNS-5'),
          sensorAssociadoEm: minutosAntes(60),
          ultimaComunicacao: minutosAntes(15),
        },
        {
          ...copiaContentor('CTN-SEM-SENSOR', null),
          sensorAssociadoEm: null,
          ultimaComunicacao: minutosAntes(60),
        },
      ],
    });

    const resultado = await verificar(AGORA);
    expect(resultado.bloqueado).toBe(false);
    if (!resultado.bloqueado) {
      const criados = resultado.alertasCriados
        .map((a) => [a.contentorId, a.sensorId])
        .sort(([a], [b]) => (a ?? '').localeCompare(b ?? ''));
      expect(criados).toEqual([
        ['CTN-CALADO', 'SNS-1'],
        ['CTN-NUNCA-LEU', 'SNS-2'],
        ['CTN-TROCADO-CALADO', 'SNS-3'],
      ]);
    }
  });

  it('does not duplicate an open alert and re-opens after RESOLVIDO', async () => {
    await prisma.copiaContentor.createMany({
      data: [
        {
          ...copiaContentor('CTN-ATIVO', 'SNS-1'),
          sensorAssociadoEm: minutosAntes(60),
          ultimaComunicacao: minutosAntes(20),
        },
        {
          ...copiaContentor('CTN-REC', 'SNS-2'),
          sensorAssociadoEm: minutosAntes(60),
          ultimaComunicacao: minutosAntes(20),
        },
        {
          ...copiaContentor('CTN-RES', 'SNS-3'),
          sensorAssociadoEm: minutosAntes(60),
          ultimaComunicacao: minutosAntes(20),
        },
        {
          ...copiaContentor('CTN-ENCHIMENTO', 'SNS-4'),
          sensorAssociadoEm: minutosAntes(60),
          ultimaComunicacao: minutosAntes(20),
        },
      ],
    });
    await prisma.alerta.createMany({
      data: [
        {
          contentorId: 'CTN-ATIVO',
          sensorId: 'SNS-1',
          tipo: 'SENSOR_SEM_COMUNICACAO',
          estado: 'ATIVO',
          descricao: 'anterior',
        },
        {
          contentorId: 'CTN-REC',
          sensorId: 'SNS-2',
          tipo: 'SENSOR_SEM_COMUNICACAO',
          estado: 'RECONHECIDO',
          reconhecidoPorId: 7,
          descricao: 'anterior',
        },
        {
          contentorId: 'CTN-RES',
          sensorId: 'SNS-3',
          tipo: 'SENSOR_SEM_COMUNICACAO',
          estado: 'RESOLVIDO',
          descricao: 'anterior',
        },
        {
          contentorId: 'CTN-ENCHIMENTO',
          tipo: 'CONTENTOR_CHEIO',
          estado: 'ATIVO',
          descricao: 'cheio',
        },
      ],
    });

    const primeira = await verificar(AGORA);
    expect(primeira.bloqueado).toBe(false);
    if (!primeira.bloqueado) {
      expect(primeira.alertasCriados.map((a) => a.contentorId).sort()).toEqual([
        'CTN-ENCHIMENTO',
        'CTN-RES',
      ]);
    }

    expect(await verificar(new Date(AGORA.getTime() + 60_000))).toEqual({
      bloqueado: false,
      alertasCriados: [],
    });
  });
});
